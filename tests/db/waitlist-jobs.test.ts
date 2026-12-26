import { resolveDeliveryLink } from "../../src/server/booking/notifications";
import { Temporal } from "@js-temporal/polyfill";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import {
  issueContractLinkFromPortal,
  loadClientPortal,
  requestClientPortalLink,
} from "../../src/server/booking/client-portal";
import { encryptSensitive } from "../../src/server/booking/crypto";
import {
  runCompletionSweep,
  runHoldExpirySweep,
  runRetentionPurgeJob,
  runWaitlistSweep,
} from "../../src/server/booking/jobs";
import { listEventTypes, loadShareView } from "../../src/server/booking/queries";
import {
  confirmInquiry,
  createInquiry,
  declineInquiry,
} from "../../src/server/booking/service";
import {
  claimWaitlistOffer,
  joinWaitlist,
  overrideWaitlistPromotion,
  verifyWaitlistEntry,
  withdrawWaitlistEntry,
} from "../../src/server/booking/waitlist";
import { connect } from "../../src/server/db";
import {
  artistSettings,
  auditLog,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  clientPortalTokens,
  contracts,
  contractTemplates,
  holds,
  notificationOutbox,
  payments,
  waitlistEntries,
} from "../../src/server/db/schema";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}

const db = connect();
afterAll(async () => {
  await db.$client.end();
});

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const ecouArtistId = "00000000-0000-4000-8000-000000000012";
const ecouActor = { id: "00000000-0000-4000-8000-000000000003", role: "artist" } as const;

function futureSaturday(weeksAhead: number) {
  const today = Temporal.Now.plainDateISO("Europe/Bucharest");
  const daysToSat = (6 - today.dayOfWeek + 7) % 7;
  return today.add({ days: daysToSat + weeksAhead * 7 }).toString();
}

function bucharestMs(date: string, time: string) {
  return Temporal.PlainDate.from(date).toPlainDateTime(time).toZonedDateTime("Europe/Bucharest").epochMilliseconds;
}

function extractHashToken(payload: unknown): string {
  const links = (payload as { links?: { url: string }[] })?.links ?? [];
  for (const link of links) {
    const match = resolveDeliveryLink(link).match(/#([A-Za-z0-9_-]+)$/);
    if (match) return match[1];
  }
  throw new Error("No hash token found in notification payload");
}

async function cleanupAll(bookingIds: string[], waitlistIds: string[], emails: string[]) {
  if (waitlistIds.length) {
    const linked = await db.select({ offerBookingId: waitlistEntries.offerBookingId })
      .from(waitlistEntries).where(inArray(waitlistEntries.id, waitlistIds));
    for (const row of linked) {
      if (row.offerBookingId && !bookingIds.includes(row.offerBookingId)) {
        bookingIds.push(row.offerBookingId);
      }
    }
    await db.delete(waitlistEntries).where(inArray(waitlistEntries.id, waitlistIds));
  }
  if (bookingIds.length) {
    await db.delete(payments).where(inArray(payments.bookingId, bookingIds));
    await db.delete(contracts).where(inArray(contracts.bookingId, bookingIds));
    await db.delete(bookingShareTokens).where(inArray(bookingShareTokens.bookingId, bookingIds));
    await db.delete(bookingActionTokens).where(inArray(bookingActionTokens.bookingId, bookingIds));
    await db.delete(holds).where(inArray(holds.bookingId, bookingIds));
    await db.delete(bookingSlots).where(inArray(bookingSlots.bookingId, bookingIds));
    await db.delete(bookings).where(inArray(bookings.id, bookingIds));
  }
  if (emails.length) {
    await db.delete(clientPortalTokens).where(inArray(clientPortalTokens.email, emails));
    await db.delete(notificationOutbox).where(inArray(notificationOutbox.to, emails));
  }
  if (bookingIds.length || waitlistIds.length) {
    const patterns = [
      ...bookingIds.map((id) => sql`${notificationOutbox.dedupeKey} LIKE ${`%${id}%`}`),
      ...waitlistIds.map((id) => sql`${notificationOutbox.dedupeKey} LIKE ${`%${id}%`}`),
    ];
    if (patterns.length) {
      await db.delete(notificationOutbox).where(or(...patterns));
    }
  }
}

test("FIFO waitlist skips earlier longer range that is still blocked and promotes later shorter range; offer blocks web inquiries", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails = [
    "wl-hold1@example.invalid",
    "wl-long@example.invalid",
    "wl-short@example.invalid",
    "wl-racer@example.invalid",
  ];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(15);
  const t16 = bucharestMs(sat, "16:00");
  const t19 = bucharestMs(sat, "19:00");
  const t20 = bucharestMs(sat, "20:00");
  const t23 = bucharestMs(sat, "23:00");
  const baseNow = Date.now();

  try {
    // Hard confirmed gig blocks 20:00–23:00.
    const [confirmedBooking] = await db.insert(bookings).values({
      reference: `WL-CONF-${Date.now().toString(36).toUpperCase()}`,
      artistId: ecouArtistId,
      eventTypeId: types[0].id,
      clientName: "Confirmed Client",
      clientEmail: "wl-hold1@example.invalid",
      clientPhone: "+40700000100",
      clientLocale: "ro",
      eventDate: sat,
      locationCity: "Iași",
      status: "confirmed",
      source: "admin",
    }).returning({ id: bookings.id });
    bookingIds.push(confirmedBooking.id);
    const confRange = sql`tstzrange(${new Date(t20).toISOString()}::timestamptz, ${new Date(t23).toISOString()}::timestamptz, '[)')`;
    await db.insert(bookingSlots).values({
      bookingId: confirmedBooking.id,
      artistId: ecouArtistId,
      eventDate: sat,
      eventRange: confRange as unknown as string,
      blockedRange: confRange as unknown as string,
      status: "confirmed",
    });

    // Inquiry holds 16:00–20:00.
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t20 }],
      clientName: "Holder Client",
      clientEmail: "wl-hold1@example.invalid",
      clientPhone: "+40700000101",
      eventTypeId: types[0].id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    // Entry 1 (earlier) wants 16:00–23:00 (still overlaps confirmed 20:00–23:00).
    const e1 = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t23 },
      clientName: "Long Range Client",
      clientEmail: "wl-long@example.invalid",
      clientPhone: "+40700000102",
      locale: "ro",
    }, { now: baseNow + 1000 });
    expect(e1.ok).toBe(true);
    if (!e1.ok) return;
    waitlistIds.push(e1.entryId);

    // Entry 2 (later) wants 16:00–19:00 (fits cleanly once inquiry is declined!).
    const e2 = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Short Range Client",
      clientEmail: "wl-short@example.invalid",
      clientPhone: "+40700000103",
      locale: "en",
    }, { now: baseNow + 2000 });
    expect(e2.ok).toBe(true);
    if (!e2.ok) return;
    waitlistIds.push(e2.entryId);

    // Verify both emails via their queued tokens.
    const verifyMails = await db.select().from(notificationOutbox)
      .where(inArray(notificationOutbox.dedupeKey, [`waitlist:verify:${e1.entryId}`, `waitlist:verify:${e2.entryId}`]));
    expect(verifyMails).toHaveLength(2);
    for (const mail of verifyMails) {
      const verified = await verifyWaitlistEntry(db, extractHashToken(mail.payload), { now: baseNow + 3000 });
      expect(verified.ok).toBe(true);
    }

    // Artist declines the 16:00–20:00 inquiry -> Entry 2 (shorter) is offered; Entry 1 stays waiting!
    const declined = await declineInquiry(db, { bookingId: inq.bookingId, actor: ecouActor }, "Busy", { now: baseNow + 4000 });
    expect(declined.ok).toBe(true);

    const [row1] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, e1.entryId));
    const [row2] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, e2.entryId));
    expect(row1.status).toBe("waiting");
    expect(row2.status).toBe("offered");
    expect(row2.offerBookingId).toBeTruthy();

    // While Entry 2's waitlist_offer hold is open, a web inquiry on 16:00–19:00 is blocked by Postgres!
    const racer = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t19 }],
      clientName: "Racer Client",
      clientEmail: "wl-racer@example.invalid",
      clientPhone: "+40700000104",
      eventTypeId: types[0].id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow + 5000 });
    expect(racer).toEqual({ ok: false, code: "slot_taken" });
  } finally {
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});

test("sweep jobs: hold expiry -> FIFO offer -> lapse -> next offer -> claim -> idempotent double runs", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails = [
    "sweep-init@example.invalid",
    "sweep-a@example.invalid",
    "sweep-b@example.invalid",
    "sweep-unverified@example.invalid",
  ];
  const types = await listEventTypes(db, "en");
  const sat = futureSaturday(16);
  const t16 = bucharestMs(sat, "16:00");
  const t20 = bucharestMs(sat, "20:00");
  const baseNow = Date.now();

  try {
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t20 }],
      clientName: "Initial Client",
      clientEmail: "sweep-init@example.invalid",
      clientPhone: "+40700000200",
      eventTypeId: types[0].id,
      locationCity: "București",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    // Client A (1st), Unverified Client (2nd, never verifies), Client B (3rd).
    const joinA = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t20 },
      clientName: "Waitlist A",
      clientEmail: "sweep-a@example.invalid",
      clientPhone: "+40700000201",
      locale: "ro",
    }, { now: baseNow + 1000 });
    expect(joinA.ok).toBe(true);
    if (!joinA.ok) return;
    waitlistIds.push(joinA.entryId);

    // Duplicate entry for same email + artist + date rejected by DB unique index.
    const dupA = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t20 },
      clientName: "Waitlist A Dup",
      clientEmail: "SWEEP-A@example.invalid",
      clientPhone: "+40700000201",
      locale: "ro",
    }, { now: baseNow + 1500 });
    expect(dupA).toEqual({ ok: false, code: "already_waiting" });

    const joinUnverified = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t20 },
      clientName: "Unverified",
      clientEmail: "sweep-unverified@example.invalid",
      clientPhone: "+40700000202",
      locale: "ro",
    }, { now: baseNow + 2000 });
    expect(joinUnverified.ok).toBe(true);
    if (!joinUnverified.ok) return;
    waitlistIds.push(joinUnverified.entryId);

    const joinB = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t20 },
      clientName: "Waitlist B",
      clientEmail: "sweep-b@example.invalid",
      clientPhone: "+40700000203",
      locale: "en",
    }, { now: baseNow + 3000 });
    expect(joinB.ok).toBe(true);
    if (!joinB.ok) return;
    waitlistIds.push(joinB.entryId);

    // Verify A and B (NOT unverified).
    const [mailA] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `waitlist:verify:${joinA.entryId}`));
    const [mailB] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `waitlist:verify:${joinB.entryId}`));
    expect((await verifyWaitlistEntry(db, extractHashToken(mailA.payload), { now: baseNow + 4000 })).ok).toBe(true);
    const verifyB = await verifyWaitlistEntry(db, extractHashToken(mailB.payload), { now: baseNow + 5000 });
    expect(verifyB).toMatchObject({ ok: true, aheadCount: 1 });

    // Backdate ONLY this test inquiry's hold (never advancing global `now` past DEMO-INQUIRY's 24h hold),
    // then run hold expiry sweep TWICE to verify idempotency.
    await db.update(holds).set({ expiresAt: new Date(baseNow - 60_000) })
      .where(eq(holds.bookingId, inq.bookingId));
    const sweep1 = await runHoldExpirySweep(db, { now: baseNow + 6000 });
    expect(sweep1.expiredCount).toBeGreaterThanOrEqual(1);
    expect(sweep1.promotedCount).toBeGreaterThanOrEqual(1);
    const sweep1Again = await runHoldExpirySweep(db, { now: baseNow + 6000 });
    expect(sweep1Again).toEqual({ expiredCount: 0, promotedCount: 0 });

    const [stateA1] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, joinA.entryId));
    expect(stateA1.status).toBe("offered");
    const [expiredMail] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `expired:client:${inq.bookingId}`));
    expect(expiredMail).toBeTruthy();

    // Backdate ONLY Client A's waitlist offer deadline and run waitlist sweep TWICE -> A lapses, unverified skipped, B offered!
    await db.update(waitlistEntries).set({ claimExpiresAt: new Date(baseNow - 30_000) })
      .where(eq(waitlistEntries.id, joinA.entryId));
    if (stateA1.offerBookingId) {
      await db.update(holds).set({ expiresAt: new Date(baseNow - 30_000) })
        .where(eq(holds.bookingId, stateA1.offerBookingId));
    }
    const wlSweep1 = await runWaitlistSweep(db, { now: baseNow + 7000 });
    expect(wlSweep1.lapsedCount).toBeGreaterThanOrEqual(1);
    expect(wlSweep1.promotedCount).toBeGreaterThanOrEqual(1);
    const wlSweep2 = await runWaitlistSweep(db, { now: baseNow + 7000 });
    expect(wlSweep2).toEqual({ lapsedCount: 0, closedCount: 0, promotedCount: 0 });

    const [stateA2] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, joinA.entryId));
    const [stateUnv] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, joinUnverified.entryId));
    const [stateB2] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, joinB.entryId));
    expect(stateA2.status).toBe("lapsed");
    expect(stateUnv.status).toBe("waiting");
    expect(stateB2.status).toBe("offered");

    // Client B claims their offer -> atomically becomes an active inquiry booking!
    const [offerMailB] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `waitlist:offer:${joinB.entryId}:${stateB2.offerBookingId}`));
    expect(offerMailB).toBeTruthy();
    const claimed = await claimWaitlistOffer(db, extractHashToken(offerMailB.payload), {
      eventTypeId: types[0].id,
      locationCity: "Cluj-Napoca",
      locationVenue: "Sala Mare",
      message: "Claimed from waitlist",
    }, { now: baseNow + 8000 });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    bookingIds.push(claimed.bookingId);

    const [claimedEntry] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, joinB.entryId));
    const [claimedBooking] = await db.select().from(bookings).where(eq(bookings.id, claimed.bookingId));
    expect(claimedEntry.status).toBe("claimed");
    expect(claimedBooking.status).toBe("inquiry");
  } finally {
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});

test("manual audited override, withdrawal promotion, completion sweep and GDPR sensitive retention purge", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails = ["ov-holder@example.invalid", "ov-1@example.invalid", "ov-2@example.invalid"];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(17);
  const t16 = bucharestMs(sat, "16:00");
  const t19 = bucharestMs(sat, "19:00");
  const baseNow = Date.now();

  try {
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t19 }],
      clientName: "Holder",
      clientEmail: "ov-holder@example.invalid",
      clientPhone: "+40700000300",
      eventTypeId: types[0].id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    const w1 = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "First Waiting",
      clientEmail: "ov-1@example.invalid",
      clientPhone: "+40700000301",
      locale: "ro",
    }, { now: baseNow + 1000 });
    const w2 = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Second Waiting",
      clientEmail: "ov-2@example.invalid",
      clientPhone: "+40700000302",
      locale: "ro",
    }, { now: baseNow + 2000 });
    expect(w1.ok && w2.ok).toBe(true);
    if (!w1.ok || !w2.ok) return;
    waitlistIds.push(w1.entryId, w2.entryId);

    // A manual offer must also target a verified contact.
    expect(await overrideWaitlistPromotion(db, w2.entryId, admin, "Priority partner", { now: baseNow + 2100 }))
      .toEqual({ ok: false, code: "invalid_state" });
    await db.update(waitlistEntries).set({emailVerifiedAt:new Date(baseNow+2500)}).where(eq(waitlistEntries.id,w2.entryId));
    // While inquiry is active, override must fail with slot_taken.
    const blockedOverride = await overrideWaitlistPromotion(db, w2.entryId, admin, "Priority partner", { now: baseNow + 3000 });
    expect(blockedOverride).toEqual({ ok: false, code: "slot_taken" });

    // Simulate a released range before automatic promotion runs.
    await db.update(holds).set({releasedAt:new Date(baseNow+3500)}).where(eq(holds.bookingId,inq.bookingId));
    await db.update(bookings).set({status:"declined"}).where(eq(bookings.id,inq.bookingId));

    // Now admin overrides to offer w2 directly (audit-logged with reason!), then verify w1 so w1 waits behind w2.
    const [verifyMail1] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `waitlist:verify:${w1.entryId}`));
    const override = await overrideWaitlistPromotion(db, w2.entryId, admin, "Agency priority event", { now: baseNow + 4000 });
    expect(override.ok).toBe(true);

    const [overrideAudit] = await db.select().from(auditLog)
      .where(and(eq(auditLog.entityId, w2.entryId), eq(auditLog.action, "waitlist.override_offered")));
    expect(overrideAudit).toBeTruthy();
    expect((overrideAudit.after as { reason?: string }).reason).toBe("Agency priority event");

    expect((await verifyWaitlistEntry(db, extractHashToken(verifyMail1.payload), { now: baseNow + 4500 })).ok).toBe(true);

    // w2 withdraws -> automatically promotes w1!
    const withdrawn = await withdrawWaitlistEntry(db, { entryId: w2.entryId, clientEmail: "ov-2@example.invalid" }, { now: baseNow + 5000 });
    expect(withdrawn.ok).toBe(true);
    const [w1After] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, w1.entryId));
    expect(w1After.status).toBe("offered");

    // Past confirmed booking + contract with expired sensitive retention -> completion sweep & retention purge!
    const pastStart = new Date(baseNow - 5 * 3_600_000);
    const pastEnd = new Date(baseNow - 2 * 3_600_000);
    const [pastBooking] = await db.insert(bookings).values({
      reference: `PAST-${Date.now().toString(36).toUpperCase()}`,
      artistId: ecouArtistId,
      eventTypeId: types[0].id,
      clientName: "Past Client",
      clientEmail: "ov-holder@example.invalid",
      clientPhone: "+40700000309",
      clientLocale: "ro",
      eventDate: "2026-01-10",
      locationCity: "Iași",
      status: "confirmed",
      source: "admin",
    }).returning({ id: bookings.id });
    bookingIds.push(pastBooking.id);
    const pastRange = sql`tstzrange(${pastStart.toISOString()}::timestamptz, ${pastEnd.toISOString()}::timestamptz, '[)')`;
    await db.insert(bookingSlots).values({
      bookingId: pastBooking.id,
      artistId: ecouArtistId,
      eventDate: "2026-01-10",
      eventRange: pastRange as unknown as string,
      blockedRange: pastRange as unknown as string,
      status: "confirmed",
    });

    const [template] = await db.select().from(contractTemplates).limit(1);
    const [contract] = await db.insert(contracts).values({
      bookingId: pastBooking.id,
      templateId: template.id,
      locale: "ro",
      fieldValues: { client_name: "Past Client" },
      sensitiveValues: encryptSensitive({ cnp: "1900101123456" }),
      consents: { termsAccepted: true, accuracyConfirmed: true, privacyRead: true },
      signedAt: new Date(baseNow - 6 * 3_600_000),
      retentionUntil: new Date(baseNow - 1000),
    }).returning({ id: contracts.id });

    const comp1 = await runCompletionSweep(db, { now: baseNow });
    expect(comp1.completedCount).toBeGreaterThanOrEqual(1);
    const comp2 = await runCompletionSweep(db, { now: baseNow });
    expect(comp2.completedCount).toBe(0);
    const [completedBooking] = await db.select().from(bookings).where(eq(bookings.id, pastBooking.id));
    expect(completedBooking.status).toBe("completed");

    const purge1 = await runRetentionPurgeJob(db, { now: baseNow });
    expect(purge1.purgedCount).toBeGreaterThanOrEqual(1);
    const purge2 = await runRetentionPurgeJob(db, { now: baseNow });
    expect(purge2.purgedCount).toBe(0);

    const [purgedContract] = await db.select().from(contracts).where(eq(contracts.id, contract.id));
    expect(purgedContract.sensitiveValues).toBeNull();
    expect(purgedContract.purgedAt).not.toBeNull();
    const [purgeAudit] = await db.select().from(auditLog)
      .where(and(eq(auditLog.entityId, contract.id), eq(auditLog.action, "contract.sensitive_purged")));
    expect(purgeAudit).toBeTruthy();
  } finally {
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});

test("artist notifyEmail/notifyWhatsapp toggles and Client Portal zero-enumeration lookup + contract issuance", async () => {
  const bookingIds: string[] = [];
  const emails = ["portal-client@example.invalid", "portal-unknown@example.invalid"];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(18);
  const t16 = bucharestMs(sat, "16:00");
  const t18 = bucharestMs(sat, "18:00");
  const baseNow = Date.now();

  try {
    // Turn off both email & WhatsApp notices for demo-ecou.
    await db.update(artistSettings).set({ notifyEmail: false, notifyWhatsapp: false })
      .where(eq(artistSettings.artistId, ecouArtistId));

    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t18 }],
      clientName: "Portal Client",
      clientEmail: "portal-client@example.invalid",
      clientPhone: "+40700000400",
      eventTypeId: types[0].id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    // WhatsApp URL hidden and artist inquiry email skipped, while client & admin still get theirs.
    expect(inq.whatsappUrl).toBeNull();
    const share = await loadShareView(db, inq.shareToken, "ro", baseNow);
    expect(share?.whatsappUrl).toBeNull();
    const [artistMail] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `inquiry:artist:${inq.bookingId}`));
    expect(artistMail).toBeUndefined();
    const [clientMail] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `inquiry:client:${inq.bookingId}`));
    expect(clientMail).toBeTruthy();

    // Confirm so the booking enters 'held' state.
    expect((await confirmInquiry(db, { bookingId: inq.bookingId, actor: ecouActor }, {}, { now: baseNow + 1000 })).ok).toBe(true);

    // Zero email enumeration: unknown email succeeds silently with zero token/outbox rows.
    await requestClientPortalLink(db, "portal-unknown@example.invalid", "ro", { now: baseNow + 2000 });
    const unknownTokens = await db.select().from(clientPortalTokens)
      .where(eq(clientPortalTokens.email, "portal-unknown@example.invalid"));
    expect(unknownTokens).toHaveLength(0);

    // Real client email gets a 15-min hashed token link.
    await requestClientPortalLink(db, "portal-client@example.invalid", "ro", { now: baseNow + 2000 });
    const portalMails = await db.select().from(notificationOutbox)
      .where(and(eq(notificationOutbox.to, "portal-client@example.invalid"), eq(notificationOutbox.kind, "client_portal_link")));
    expect(portalMails).toHaveLength(1);
    const rawPortalToken = extractHashToken(portalMails[0].payload);

    const portal = await loadClientPortal(db, rawPortalToken, "ro", baseNow + 3000);
    expect(portal?.bookings.some((b) => b.id === inq.bookingId && b.canSignContract)).toBe(true);

    // Issuing a fresh contract link from the verified client portal works!
    const issued = await issueContractLinkFromPortal(db, rawPortalToken, inq.bookingId, baseNow + 4000);
    expect(issued.ok).toBe(true);
    if (issued.ok) expect(issued.contractUrl).toMatch(/\/contract\/[A-Za-z0-9_-]+$/);

    // Expired portal token is rejected.
    const expiredPortal = await loadClientPortal(db, rawPortalToken, "ro", baseNow + 20 * 60_000);
    expect(expiredPortal).toBeNull();
  } finally {
    await db.update(artistSettings).set({ notifyEmail: true, notifyWhatsapp: true })
      .where(eq(artistSettings.artistId, ecouArtistId));
    await cleanupAll(bookingIds, [], emails);
  }
});
