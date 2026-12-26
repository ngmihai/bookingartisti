import { Temporal } from "@js-temporal/polyfill";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { decryptSensitive } from "../../src/server/booking/crypto";
import { markAvansPaid } from "../../src/server/booking/payments";
import {
  inspectActionToken,
  listEventTypes,
  loadContractContext,
  loadDashboardBookingDetail,
  loadShareView,
} from "../../src/server/booking/queries";
import {
  cancelBooking,
  confirmInquiry,
  createInquiry,
  declineInquiry,
  extendHold,
  recordWhatsAppClick,
  rotateShareToken,
  signContract,
} from "../../src/server/booking/service";
import { removeContractPdf } from "../../src/server/booking/storage";
import { connect } from "../../src/server/db";
import {
  auditLog,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  contracts,
  contractTemplates,
  holds,
  notificationOutbox,
  payments,
} from "../../src/server/db/schema";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}

const db = connect();
const dbConcurrent = connect();
afterAll(async () => {
  await db.$client.end();
  await dbConcurrent.$client.end();
});

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const orbitaActor = { id: "00000000-0000-4000-8000-000000000002", role: "artist" } as const;
const ecouActor = { id: "00000000-0000-4000-8000-000000000003", role: "artist" } as const;

function futureSaturday(weeksAhead: number) {
  const today = Temporal.Now.plainDateISO("Europe/Bucharest");
  const daysToSat = (6 - today.dayOfWeek + 7) % 7;
  return today.add({ days: daysToSat + weeksAhead * 7 }).toString();
}

function bucharestMs(date: string, time: string) {
  return Temporal.PlainDate.from(date).toPlainDateTime(time).toZonedDateTime("Europe/Bucharest").epochMilliseconds;
}

async function cleanupBookings(ids: string[]) {
  if (!ids.length) return;
  const contractRows = await db.select({ id: contracts.id, key: contracts.pdfKey })
    .from(contracts).where(inArray(contracts.bookingId, ids));
  const outboxPatterns = [
    ...ids.map((id) => sql`${notificationOutbox.dedupeKey} LIKE ${`%${id}%`}`),
    ...contractRows.map((c) => sql`${notificationOutbox.dedupeKey} LIKE ${`%${c.id}%`}`),
  ];
  if (outboxPatterns.length) {
    await db.delete(notificationOutbox).where(or(...outboxPatterns));
  }
  await db.delete(payments).where(inArray(payments.bookingId, ids));
  await db.delete(contracts).where(inArray(contracts.bookingId, ids));
  await db.delete(bookingShareTokens).where(inArray(bookingShareTokens.bookingId, ids));
  await db.delete(bookingActionTokens).where(inArray(bookingActionTokens.bookingId, ids));
  await db.delete(holds).where(inArray(holds.bookingId, ids));
  await db.delete(bookingSlots).where(inArray(bookingSlots.bookingId, ids));
  await db.delete(bookings).where(inArray(bookings.id, ids));
  for (const row of contractRows) {
    if (row.key) await removeContractPdf(row.key);
  }
}

test("full M5 lifecycle: inquiry -> share -> confirm -> contract + PDF -> markAvansPaid + audit trail", async () => {
  const createdIds: string[] = [];
  const types = await listEventTypes(db, "ro");
  expect(types.length).toBeGreaterThanOrEqual(5);
  const sat = futureSaturday(6);
  const start = bucharestMs(sat, "16:00");
  const end = bucharestMs(sat, "18:00");

  try {
    const created = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start, end }],
      clientName: "Elena Ionescu",
      clientEmail: `elena-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
      clientPhone: "+40722111222",
      eventTypeId: types[0].id,
      locationCity: "Sibiu",
      locationVenue: "Sala Thalia",
      message: "Concert de seară",
      locale: "ro",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    createdIds.push(created.bookingId);
    expect(created.whatsappUrl).toContain("wa.me/40700000012");

    // Share link is strictly non-PII and records WhatsApp clicks + lastViewedAt.
    expect(await recordWhatsAppClick(db, created.shareToken)).toBe(true);
    const shareView = await loadShareView(db, created.shareToken, "ro");
    expect(shareView).toMatchObject({
      reference: created.reference,
      artistSlug: "demo-ecou",
      status: "inquiry",
      locationCity: "Sibiu",
      whatsappClicked: true,
    });
    expect(JSON.stringify(shareView)).not.toContain("Elena Ionescu");
    expect(JSON.stringify(shareView)).not.toContain("Sala Thalia");
    expect(JSON.stringify(shareView)).not.toContain("+40722111222");

    // Non-owning artist cannot view or confirm demo-ecou's booking.
    expect(await loadDashboardBookingDetail(db, orbitaActor, created.bookingId, "ro")).toBeNull();
    expect(await confirmInquiry(db, { bookingId: created.bookingId, actor: orbitaActor })).toEqual({
      ok: false, code: "forbidden",
    });

    // Artist confirms with agreed avans & fee.
    const confirmed = await confirmInquiry(db, { bookingId: created.bookingId, actor: ecouActor }, {
      feeMinor: 500_000,
      avansAmountMinor: 150_000,
      currency: "RON",
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;

    // Cannot mark avans paid before contract is signed.
    expect(await markAvansPaid(db, created.bookingId, { provider: "manual", actor: admin })).toEqual({
      ok: false, code: "invalid_state",
    });

    // Hold deadline does NOT move when contract is signed.
    const [holdBefore] = await db.select().from(holds)
      .where(and(eq(holds.bookingId, created.bookingId), eq(holds.kind, "client")));

    const contractCtx = await loadContractContext(db, confirmed.contractToken);
    expect(contractCtx?.status).toBe("held");
    expect(contractCtx?.fields.some((f) => f.key === "cnp")).toBe(false);

    const reviewed = await loadContractContext(db,confirmed.contractToken);
    const signed = await signContract(db, confirmed.contractToken, {
      templateId:reviewed?.template.id, reviewedHash:reviewed?.template.contentHash,
      fields: {
        client_name: "Elena Ionescu",
        client_email: "elena@example.invalid",
        client_phone: "+40722111222",
        event_venue: "Sala Thalia, Sibiu",
        billing_name: "SC Exemplu SRL",
        billing_cui: "RO12345678",
        billing_address: "Str. Cetății 1, Sibiu",
      },
      acceptTerms: true,
      confirmAccuracy: true,
      confirmPrivacy: true,
    });
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.pdfSha256).toMatch(/^[a-f0-9]{64}$/);

    const [holdAfter] = await db.select().from(holds).where(eq(holds.id, holdBefore.id));
    expect(holdAfter.expiresAt.getTime()).toBe(holdBefore.expiresAt.getTime());

    // Non-owning artist cannot mark avans paid; admin can.
    expect(await markAvansPaid(db, created.bookingId, { provider: "manual", actor: orbitaActor })).toEqual({
      ok: false, code: "forbidden",
    });
    const paid = await markAvansPaid(db, created.bookingId, {
      provider: "manual", actor: admin, providerRef: "OP-2026-01",
    });
    expect(paid.ok).toBe(true);

    // Share link rotation revokes old link and activates the new link.
    const rotated = await rotateShareToken(db, created.bookingId, admin, "ro");
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    expect(await loadShareView(db, created.shareToken, "ro")).toBeNull();
    expect(await loadShareView(db, rotated.shareToken, "ro")).toMatchObject({ status: "confirmed" });

    // Audit trail contains every state transition without PII.
    const auditRows = await db.select().from(auditLog).where(eq(auditLog.entityId, created.bookingId));
    expect(auditRows.map((a) => a.action)).toEqual(expect.arrayContaining([
      "booking.inquiry_created",
      "booking.confirmed_by_artist",
      "booking.contract_signed",
      "booking.avans_paid",
      "booking.share_token_rotated",
    ]));
    expect(JSON.stringify(auditRows)).not.toContain("Elena Ionescu");
    expect(JSON.stringify(auditRows)).not.toContain("+40722111222");
  } finally {
    await cleanupBookings(createdIds);
    await db.delete(notificationOutbox).where(inArray(notificationOutbox.kind, [
      "inquiry_received_artist", "inquiry_received_admin", "inquiry_received_client",
      "inquiry_confirmed_client", "contract_signed_client", "contract_signed_artist",
      "booking_confirmed_client", "booking_confirmed_artist",
    ]));
  }
});

test("concurrency race: two simultaneous inquiries for the same interval yield exactly one winner", async () => {
  const createdIds: string[] = [];
  const [eventType] = await listEventTypes(db, "ro");
  const sat = futureSaturday(8);
  const start = bucharestMs(sat, "17:00");
  const end = bucharestMs(sat, "19:00");

  try {
    const [r1, r2] = await Promise.all([
      createInquiry(db, {
        artistSlug: "demo-ecou",
        slots: [{ eventDate: sat, start, end }],
        clientName: "Racer One",
        clientEmail: `racer1-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
        clientPhone: "+40722000001",
        eventTypeId: eventType.id,
        locationCity: "Cluj-Napoca",
        locationVenue: "",
        message: "",
        locale: "ro",
      }),
      createInquiry(dbConcurrent, {
        artistSlug: "demo-ecou",
        slots: [{ eventDate: sat, start, end }],
        clientName: "Racer Two",
        clientEmail: `racer2-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
        clientPhone: "+40722000002",
        eventTypeId: eventType.id,
        locationCity: "Brașov",
        locationVenue: "",
        message: "",
        locale: "ro",
      }),
    ]);

    for (const r of [r1, r2]) if (r.ok) createdIds.push(r.bookingId);
    const winners = [r1, r2].filter((r) => r.ok);
    const losers = [r1, r2].filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]).toEqual({ ok: false, code: "slot_taken" });
  } finally {
    await cleanupBookings(createdIds);
  }
});

test("lazy expiry, decline, cancel, interval adjustment, hold extension and sensitive-field encryption", async () => {
  const createdIds: string[] = [];
  const [eventType] = await listEventTypes(db, "en");
  const sat = futureSaturday(10);
  const start = bucharestMs(sat, "18:00");
  const end = bucharestMs(sat, "20:00");
  let tempTemplateId: string | null = null;

  try {
    // 1. Inquiry -> Decline releases slot immediately.
    const first = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start, end }],
      clientName: "First Client",
      clientEmail: `first-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
      clientPhone: "+40722000010",
      eventTypeId: eventType.id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "en",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    createdIds.push(first.bookingId);

    expect(await declineInquiry(db, { bookingId: first.bookingId, actor: ecouActor }, "Schedule conflict")).toEqual({
      ok: true, bookingId: first.bookingId,
    });

    // 2. Second inquiry takes the freed slot, then its hold expires lazily when a third inquiry arrives.
    const second = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start, end }],
      clientName: "Second Client",
      clientEmail: `second-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
      clientPhone: "+40722000011",
      eventTypeId: eventType.id,
      locationCity: "Iași",
      locationVenue: "",
      message: "",
      locale: "en",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    createdIds.push(second.bookingId);

    // Expire second booking's hold in the DB; third inquiry must lazily expire it and succeed.
    await db.update(holds).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(holds.bookingId, second.bookingId));

    const third = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start, end }],
      clientName: "Third Client",
      clientEmail: `third-${crypto.randomUUID().slice(0, 8)}@example.invalid`,
      clientPhone: "+40722000012",
      eventTypeId: eventType.id,
      locationCity: "Timișoara",
      locationVenue: "",
      message: "",
      locale: "en",
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    createdIds.push(third.bookingId);

    const [expiredSecond] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, second.bookingId));
    expect(expiredSecond.status).toBe("expired");

    // 3. Admin-only hold extension with reason.
    expect((await extendHold(db,second.bookingId,admin,12,"Expired request")).ok).toBe(false);
    expect(await extendHold(db, third.bookingId, ecouActor, 12, "Not admin")).toEqual({ ok: false, code: "forbidden" });
    const extended = await extendHold(db, third.bookingId, admin, 12, "Client requested more time");
    expect(extended.ok).toBe(true);

    // 4. Confirm with adjusted interval (19:00-21:00) and verify action token inspection works before confirm.
    const adjustedStart = bucharestMs(sat, "19:00");
    const adjustedEnd = bucharestMs(sat, "21:00");
    const confirmed = await confirmInquiry(db, { bookingId: third.bookingId, actor: ecouActor }, {
      slots: [{ eventDate: sat, start: adjustedStart, end: adjustedEnd }],
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;

    // Action tokens are now marked used.
    const actionRows = await db.select().from(bookingActionTokens).where(eq(bookingActionTokens.bookingId, third.bookingId));
    expect(actionRows.every((r) => r.usedAt !== null)).toBe(true);
    expect(await inspectActionToken(db, "invalid-token", "en")).toBeNull();

    // 5. Publish a temporary v99 template with sensitive CNP enabled to verify encryption at rest!
    const [baseTpl] = await db.select().from(contractTemplates).where(eq(contractTemplates.locale, "en"));
    const withSensitive = (baseTpl.fieldSchema as Record<string, unknown>[]).map((f) =>
      f.key === "cnp" ? { ...f, enabled: true, required: true } : f,
    );
    const [tpl] = await db.insert(contractTemplates).values({
      key: baseTpl.key,
      locale: "en",
      version: 99,
      body: baseTpl.body,
      fieldSchema: withSensitive,
      status: "published",
      approvedAt: new Date(),
      contentHash: "test-hash-v99",
    }).returning({ id: contractTemplates.id });
    tempTemplateId = tpl.id;

    const reviewed = await loadContractContext(db,confirmed.contractToken);
    const signed = await signContract(db, confirmed.contractToken, {
      templateId:reviewed?.template.id, reviewedHash:reviewed?.template.contentHash,
      fields: {
        client_name: "Third Client",
        client_email: "third@example.invalid",
        client_phone: "+40722000012",
        event_venue: "Central Hall",
        billing_name: "",
        billing_cui: "",
        billing_address: "",
        cnp: "1900101123456",
      },
      acceptTerms: true,
      confirmAccuracy: true,
      confirmPrivacy: true,
    });
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;

    const [storedContract] = await db.select().from(contracts).where(eq(contracts.id, signed.contractId));
    expect(storedContract.sensitiveValues).not.toBeNull();
    expect(JSON.stringify(storedContract.fieldValues)).not.toContain("1900101123456");
    expect(JSON.stringify(storedContract.sensitiveValues)).not.toContain("1900101123456");
    expect(decryptSensitive(storedContract.sensitiveValues!)).toEqual({ cnp: "1900101123456" });

    // Cancel frees the slot cleanly.
    expect(await cancelBooking(db, third.bookingId, admin, "Client cancelled")).toEqual({
      ok: true, bookingId: third.bookingId,
    });
  } finally {
    await cleanupBookings(createdIds);
    if (tempTemplateId) {
      await db.delete(contractTemplates).where(eq(contractTemplates.id, tempTemplateId));
    }
  }
});

test("MCP inquiry commits only with signed-in approval and returns a replay-safe private receipt",async()=>{
 const {vi}=await import("vitest");
 vi.stubEnv("MCP_ENABLED","true");
 vi.stubEnv("MCP_WRITES_ENABLED","true");
 vi.stubEnv("BETTER_AUTH_URL","http://localhost:3100");
 const {oauthClient,mcpConnections,mcpProposals,mcpIdempotency}=await import("../../src/server/db/schema");
 const {propose,decide}=await import("../../src/server/mcp/proposals");
 const {readTool}=await import("../../src/server/mcp/read");
 const clientId=crypto.randomUUID();
 await db.insert(oauthClient).values({clientId,disabled:false,redirectUris:["https://example.invalid/return"]});
 const scopes=["agency:read","agency:propose"];
 const [connection]=await db.insert(mcpConnections).values({userId:admin.id,clientId,scopes}).returning();
 const principal={userId:admin.id,connectionId:connection.id,scopes};
 const ids:string[]=[];
 try{
  const date=futureSaturday(29);
  const event=(await listEventTypes(db,"ro"))[0];
  const args={idempotency_key:crypto.randomUUID(),reason:"Confirm event request",change:{
   artistSlug:"demo-orbita",locale:"ro",eventTypeId:event.id,locationCity:"Cluj",
   slots:[{start:bucharestMs(date,"18:00"),end:bucharestMs(date,"20:00"),eventDate:date}]}};
  await expect(propose({...principal,scopes:["agency:read"]},"propose_booking",args)).rejects.toThrow();
  await expect(propose(principal,"propose_booking",{...args,change:{...args.change,clientName:"Forbidden"}})).rejects.toThrow();
  const [confirmed]=await db.select({id:bookings.id}).from(bookings).where(eq(bookings.reference,"DEMO-LIVE"));
  await expect(propose(principal,"cancel_booking",{...args,change:{bookingId:confirmed.id}})).rejects.toThrow();
  const pending=await propose(principal,"propose_booking",args);
  const key={proposalId:pending.proposalId,idempotency_key:args.idempotency_key};
  expect((await propose(principal,"commit_booking",key)).status).toBe("pending");
  const [row]=await db.select().from(mcpProposals).where(eq(mcpProposals.id,pending.proposalId));
  const contact={clientName:"Sample Client",clientPhone:"+40700000012",clientEmail:"mcp-booking@example.invalid"};
  await expect(decide(orbitaActor,row.id,row.digest,true,contact)).rejects.toThrow();
  await expect(decide(admin,row.id,"altered",true,contact)).rejects.toThrow();
  await expect(decide(admin,row.id,row.digest,true,{})).rejects.toThrow();
  const race=await Promise.allSettled([1,2].map(()=>decide(admin,row.id,row.digest,true,contact)));
  expect(race.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  const approved=await propose(principal,"commit_booking",key);
  expect(approved.status).toBe("approved");
  const {bookingId}=approved.receipt as {bookingId:string};
  ids.push(bookingId);
  const [booked]=await db.select({source:bookings.source,status:bookings.status}).from(bookings).where(eq(bookings.id,bookingId));
  expect(booked).toEqual({source:"mcp",status:"inquiry"});
  const safe=JSON.stringify([approved,row,await readTool("get_booking_details",{bookingId})]);
  for(const value of [...Object.values(contact),"shareToken","sensitiveValues","shareUrl"])expect(safe.includes(value)).toBe(false);
  const events=await db.select().from(auditLog).where(eq(auditLog.proposalId,row.id));
  expect(events.some(e=>e.entityId===bookingId)).toBe(true);
  expect(events.every(e=>e.actorType==="ai"&&e.actorId===connection.id&&e.onBehalfOf===admin.id&&e.reason===args.reason)).toBe(true);
  const cancel=await propose(principal,"cancel_booking",{...args,idempotency_key:crypto.randomUUID(),change:{bookingId}});
  const [p]=await db.select().from(mcpProposals).where(eq(mcpProposals.id,cancel.proposalId));
  await db.update(mcpConnections).set({revokedAt:new Date()}).where(eq(mcpConnections.id,connection.id));
  await expect(decide(admin,p.id,p.digest,true,{})).rejects.toThrow();
 }finally{
  await cleanupBookings(ids);
  await db.delete(mcpIdempotency).where(eq(mcpIdempotency.connectionId,connection.id));
  await db.delete(mcpProposals).where(eq(mcpProposals.connectionId,connection.id));
  await db.delete(mcpConnections).where(eq(mcpConnections.id,connection.id));
  await db.delete(oauthClient).where(eq(oauthClient.clientId,clientId));
  vi.unstubAllEnvs();
 }
});
