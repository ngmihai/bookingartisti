import { resolveDeliveryLink } from "../../src/server/booking/notifications";
import { Temporal } from "@js-temporal/polyfill";
import { eq, inArray } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { runHoldExpirySweep, runWaitlistSweep } from "../../src/server/booking/jobs";
import { listEventTypes } from "../../src/server/booking/queries";
import { createInquiry } from "../../src/server/booking/service";
import { joinWaitlist, promoteWaitlist, verifyWaitlistEntry } from "../../src/server/booking/waitlist";
import { connect } from "../../src/server/db";
import {
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  holds,
  notificationOutbox,
  waitlistEntries,
} from "../../src/server/db/schema";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}

const db = connect();
afterAll(async () => {
  await db.$client.end();
});

const ecouArtistId = "00000000-0000-4000-8000-000000000012";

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
    await db.delete(bookingShareTokens).where(inArray(bookingShareTokens.bookingId, bookingIds));
    await db.delete(bookingActionTokens).where(inArray(bookingActionTokens.bookingId, bookingIds));
    await db.delete(holds).where(inArray(holds.bookingId, bookingIds));
    await db.delete(bookingSlots).where(inArray(bookingSlots.bookingId, bookingIds));
    await db.delete(bookings).where(inArray(bookings.id, bookingIds));
  }
  if (emails.length) {
    await db.delete(notificationOutbox).where(inArray(notificationOutbox.to, emails));
  }
}

test("own-booking guard, phone/alias queue stuffing protection, and honeypot rejection", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails = [
    "Own.Holder@gmail.com",
    "ownholder+2@gmail.com",
    "second.person@example.invalid",
    "legit.waiter@example.invalid",
    "legit.waiter+dup@example.invalid",
    "another.alias@example.invalid",
    "honeypot.bot@example.invalid",
  ];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(24);
  const t16 = bucharestMs(sat, "16:00");
  const t19 = bucharestMs(sat, "19:00");
  const baseNow = Date.now();

  try {
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t19 }],
      clientName: "Own Holder",
      clientEmail: "Own.Holder@gmail.com",
      clientPhone: "0745 111 222",
      eventTypeId: types[0].id,
      locationCity: "Brașov",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    // Honeypot filled -> immediate silent bot rejection with zero DB/email side effects.
    const bot = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Bot User",
      clientEmail: "honeypot.bot@example.invalid",
      clientPhone: "+40799000111",
      locale: "ro",
      website: "https://spam.example",
    }, { now: baseNow + 100 });
    expect(bot).toEqual({ ok: false, code: "bot_check_failed" });
    const botMail = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.to, "honeypot.bot@example.invalid"));
    expect(botMail).toHaveLength(0);

    // Booking holder joining with canonical email / Gmail +alias is blocked as already_booked.
    const ownByEmail = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Own Holder",
      clientEmail: "ownholder+2@gmail.com",
      clientPhone: "+40755000111",
      locale: "ro",
    }, { now: baseNow + 200 });
    expect(ownByEmail).toEqual({ ok: false, code: "already_booked" });

    // Booking holder joining with a completely different email but same normalized phone -> neutral duplicate_contact.
    const ownByPhone = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Other Email Same Phone",
      clientEmail: "second.person@example.invalid",
      clientPhone: "+40745111222",
      locale: "ro",
    }, { now: baseNow + 300 });
    expect(ownByPhone).toEqual({ ok: false, code: "duplicate_contact" });

    // Legitimate client joins with an international (+44) number.
    const legit = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Legit Client",
      clientEmail: "legit.waiter@example.invalid",
      clientPhone: "+44 7700 900123",
      locale: "en",
    }, { now: baseNow + 400 });
    expect(legit.ok).toBe(true);
    if (!legit.ok) return;
    waitlistIds.push(legit.entryId);

    // Same waitlist person trying +alias is blocked as already_waiting.
    const aliasStuff = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Legit Alias",
      clientEmail: "legit.waiter+dup@example.invalid",
      clientPhone: "+447700900999",
      locale: "en",
    }, { now: baseNow + 500 });
    expect(aliasStuff).toEqual({ ok: false, code: "already_waiting" });

    // Same waitlist person trying another email with same normalized international phone -> duplicate_contact.
    const phoneStuff = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Legit Phone Reuse",
      clientEmail: "another.alias@example.invalid",
      clientPhone: "0044 7700 900123",
      locale: "en",
    }, { now: baseNow + 600 });
    expect(phoneStuff).toEqual({ ok: false, code: "duplicate_contact" });
  } finally {
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});

test("self-squat exclusion skips expired holder's waitlist row and promotes next client", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails = ["squat-holder@example.invalid", "next-fair@example.invalid"];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(25);
  const t16 = bucharestMs(sat, "16:00");
  const t19 = bucharestMs(sat, "19:00");
  const baseNow = Date.now();

  try {
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t19 }],
      clientName: "Squat Holder",
      clientEmail: "squat-holder@example.invalid",
      clientPhone: "+40711222333",
      eventTypeId: types[0].id,
      locationCity: "Cluj-Napoca",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    // Simulate a legacy pre-existing verified waitlist row for the same phone number alongside a fair client behind them.
    const [selfRow] = await db.insert(waitlistEntries).values({
      artistId: ecouArtistId,
      eventDate: sat,
      requestedRange: `[${new Date(t16).toISOString()},${new Date(t19).toISOString()})`,
      clientName: "Squat Self Row",
      clientEmail: "squat-other@example.invalid",
      canonicalEmail: "squat-other@example.invalid",
      clientPhone: "+40711222333",
      normalizedPhone: "+40711222333",
      locale: "ro",
      status: "waiting",
      createdAt: new Date(baseNow + 100),
      emailVerifiedAt: new Date(baseNow + 150),
    }).returning({ id: waitlistEntries.id });
    waitlistIds.push(selfRow.id);

    const fair = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Fair Client",
      clientEmail: "next-fair@example.invalid",
      clientPhone: "+40744555666",
      locale: "ro",
    }, { now: baseNow + 200 });
    expect(fair.ok).toBe(true);
    if (!fair.ok) return;
    waitlistIds.push(fair.entryId);

    const [fairVerifyMail] = await db.select().from(notificationOutbox)
      .where(eq(notificationOutbox.dedupeKey, `waitlist:verify:${fair.entryId}`));
    expect((await verifyWaitlistEntry(db, extractHashToken(fairVerifyMail.payload), { now: baseNow + 300 })).ok).toBe(true);

    // Expire the holder's inquiry hold and run sweep -> selfRow skipped, fair client offered!
    await db.update(holds).set({ expiresAt: new Date(baseNow - 10_000) })
      .where(eq(holds.bookingId, inq.bookingId));
    await runHoldExpirySweep(db, { now: baseNow + 400 });

    const [selfAfter] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, selfRow.id));
    const [fairAfter] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, fair.entryId));
    expect(selfAfter.status).toBe("waiting");
    expect(fairAfter.status).toBe("offered");

    // Verify direct promoteWaitlist excludeIdentities works as well when called with email match.
    const res = await promoteWaitlist(db, ecouArtistId, {
      now: baseNow + 500,
      excludeIdentities: [{ canonicalEmail: "squat-other@example.invalid" }],
    });
    expect(res.promotedEntryIds).toHaveLength(0);
  } finally {
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});

test("unverified daily waitlist cap and runWaitlistSweep verification expiry cleanup", async () => {
  const bookingIds: string[] = [];
  const waitlistIds: string[] = [];
  const emails: string[] = ["cap-holder@example.invalid"];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(26);
  const t16 = bucharestMs(sat, "16:00");
  const t19 = bucharestMs(sat, "19:00");
  const baseNow = Date.now();
  const prevCap = process.env.MAX_UNVERIFIED_WAITLIST_PER_DAY;
  process.env.MAX_UNVERIFIED_WAITLIST_PER_DAY = "3";

  try {
    const inq = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t19 }],
      clientName: "Cap Holder",
      clientEmail: "cap-holder@example.invalid",
      clientPhone: "+40700111000",
      eventTypeId: types[0].id,
      locationCity: "Timișoara",
      locationVenue: "",
      message: "",
      locale: "ro",
    }, { now: baseNow });
    expect(inq.ok).toBe(true);
    if (!inq.ok) return;
    bookingIds.push(inq.bookingId);

    for (let i = 1; i <= 3; i++) {
      const email = `unverified-${i}@example.invalid`;
      emails.push(email);
      const joined = await joinWaitlist(db, {
        artistSlug: "demo-ecou",
        slot: { eventDate: sat, start: t16, end: t19 },
        clientName: `Unverified ${i}`,
        clientEmail: email,
        clientPhone: `+4070011100${i}`,
        locale: "ro",
      }, { now: baseNow + i * 100 });
      expect(joined.ok).toBe(true);
      if (joined.ok) waitlistIds.push(joined.entryId);
    }

    // 4th unverified attempt exceeds daily cap of 3 and queues 0 emails.
    emails.push("unverified-4@example.invalid");
    const capped = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Unverified 4",
      clientEmail: "unverified-4@example.invalid",
      clientPhone: "+40700111004",
      locale: "ro",
    }, { now: baseNow + 500 });
    expect(capped).toEqual({ ok: false, code: "too_many_entries" });
    expect(await db.select().from(notificationOutbox).where(eq(notificationOutbox.to, "unverified-4@example.invalid"))).toHaveLength(0);

    // Backdate verification deadline of the 3 unverified rows and verify runWaitlistSweep closes them cleanly.
    await db.update(waitlistEntries).set({ verifyExpiresAt: new Date(baseNow - 60_000) })
      .where(inArray(waitlistEntries.id, waitlistIds));
    const sweep = await runWaitlistSweep(db, { now: baseNow + 600 });
    expect(sweep.closedCount).toBeGreaterThanOrEqual(3);

    const closedRows = await db.select().from(waitlistEntries).where(inArray(waitlistEntries.id, waitlistIds));
    expect(closedRows.every((r) => r.status === "closed" && r.verifyTokenHash === null)).toBe(true);

    // Now that unverified rows are closed, a new visitor can join again.
    const afterSweep = await joinWaitlist(db, {
      artistSlug: "demo-ecou",
      slot: { eventDate: sat, start: t16, end: t19 },
      clientName: "Unverified 4",
      clientEmail: "unverified-4@example.invalid",
      clientPhone: "+40700111004",
      locale: "ro",
    }, { now: baseNow + 700 });
    expect(afterSweep.ok).toBe(true);
    if (afterSweep.ok) waitlistIds.push(afterSweep.entryId);
  } finally {
    if (prevCap === undefined) delete process.env.MAX_UNVERIFIED_WAITLIST_PER_DAY;
    else process.env.MAX_UNVERIFIED_WAITLIST_PER_DAY = prevCap;
    await cleanupAll(bookingIds, waitlistIds, emails);
  }
});
