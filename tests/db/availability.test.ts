import { eq, sql } from "drizzle-orm";
import { prepareValidatedSlots } from "../../src/server/booking/helpers";
import { afterAll, expect, test } from "vitest";
import { loadAvailability } from "../../src/server/booking/load-availability";
import { connect } from "../../src/server/db";
import { artistSettings, bookings, dateOverrides, dateOverrideIntervals, holds } from "../../src/server/db/schema";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}
const db = connect();
afterAll(() => db.$client.end());

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const artist = { id: "00000000-0000-4000-8000-000000000002", role: "artist" } as const;
const own = "00000000-0000-4000-8000-000000000011";
const other = "00000000-0000-4000-8000-000000000012";
const local = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Bucharest", hour: "2-digit", minute: "2-digit", hour12: false,
});

test.each([
  ["DEMO-LIVE", "partial"],
  ["DEMO-INQUIRY", "available"],
] as const)("%s subtracts the same hours but yields %s", async (reference, status) => {
  const [row] = await db.select({ date: bookings.eventDate }).from(bookings).where(eq(bookings.reference, reference));
  const result = await loadAvailability(db, artist, own, row.date);
  expect(result?.status).toBe(status);
  expect(result?.free.map(({ start, end }) => [local.format(start), local.format(end)]))
    .toEqual([["16:00", "18:00"], ["20:00", "23:00"]]);
  expect(await loadAvailability(db, admin, other, row.date)).toMatchObject({ status: "available" });
  expect(await loadAvailability(db, artist, other, row.date)).toBeNull();
});

test("a stale inquiry no longer reduces availability at its deadline, without mutating booking state", async () => {
  const [row] = await db.select({ date: bookings.eventDate, expiresAt: holds.expiresAt })
    .from(bookings).innerJoin(holds, eq(holds.bookingId, bookings.id)).where(eq(bookings.reference, "DEMO-INQUIRY"));
  const result = await loadAvailability(db, admin, own, row.date, { now: row.expiresAt.getTime() });
  expect(result?.free.map(({ start, end }) => [local.format(start), local.format(end)])).toEqual([["16:00", "23:00"]]);
  const [after] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.reference, "DEMO-INQUIRY"));
  expect(after.status).toBe("inquiry");
});

test("a date-specific travel override inherits when null but can explicitly disable an artist's travel time", async () => {
  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    const [booking] = await tx.select({ date: bookings.eventDate }).from(bookings).where(eq(bookings.reference, "DEMO-LIVE"));
    await tx.update(artistSettings).set({ travelBufferMin: 60 }).where(eq(artistSettings.artistId, own));
    const [override] = await tx.insert(dateOverrides).values({
      artistId: own, eventDate: booking.date, kind: "custom_intervals",
    }).returning({ id: dateOverrides.id });
    await tx.insert(dateOverrideIntervals).values({
      dateOverrideId: override.id,
      startAt: sql`(${booking.date}::date + time '15:00') AT TIME ZONE 'Europe/Bucharest'`,
      endAt: sql`(${booking.date}::date + time '22:00') AT TIME ZONE 'Europe/Bucharest'`,
    });
    const free = async () => {
      const result = await loadAvailability(tx, artist, own, booking.date, { city: "Sibiu" });
      return result?.free.map(({ start, end }) => [local.format(start), local.format(end)]);
    };
    expect(await free()).toEqual([["15:00", "17:00"], ["21:00", "22:00"]]);
    const [{ start }] = await tx.execute<{start:number}>(sql`select extract(epoch from
      ((${booking.date}::date + time '17:00') at time zone 'Europe/Bucharest')) * 1000 as start`);
    const requested = [{eventDate:booking.date,start:Number(start),end:Number(start)+3600000}];
    expect((await prepareValidatedSlots(tx,own,requested,Date.now(),{city:"Sibiu"})).ok).toBe(false);
    expect((await prepareValidatedSlots(tx,own,requested,Date.now(),{city:"Brasov"})).ok).toBe(true);
    await tx.update(dateOverrides).set({ travelBufferMin: 0 }).where(eq(dateOverrides.id, override.id));
    expect(await free()).toEqual([["15:00", "18:00"], ["20:00", "22:00"]]);
    throw rollback;
  })).rejects.toBe(rollback);
});

test("reads stored ranges across dates, including a candidate's buffers beyond both cutoffs", async () => {
  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    const date = "2037-01-06";
    const now = Date.parse("2037-01-01T00:00Z");
    await tx.insert(dateOverrides).values([
      { artistId: own, eventDate: date, kind: "available", bufferBeforeMin: 60, bufferAfterMin: 60 },
      { artistId: own, eventDate: "2037-01-07", kind: "blocked", dayCutoff: "06:00" },
    ]);
    // UTC: the open day is [02:00, next 04:00). The first and last blocks
    // are outside it; the middle one's stored block outlasts its actual gig.
    await tx.execute(sql`
      INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
      SELECT b.id, b.artist_id, v.day, b.status, v.gig, v.block
      FROM bookings b CROSS JOIN (VALUES
        ('2037-01-05'::date, '[2037-01-06 00:00Z,2037-01-06 01:30Z)'::tstzrange, '[2037-01-06 00:00Z,2037-01-06 01:30Z)'::tstzrange),
        ('2037-01-06', '[2037-01-06 11:00Z,2037-01-06 12:00Z)', '[2037-01-06 10:30Z,2037-01-06 12:30Z)'),
        ('2037-01-07', '[2037-01-07 04:30Z,2037-01-07 06:00Z)', '[2037-01-07 04:30Z,2037-01-07 06:00Z)')
      ) AS v(day, gig, block) WHERE b.reference = 'DEMO-LIVE'
    `);
    expect(await loadAvailability(tx, artist, own, date, { now })).toMatchObject({
      status: "partial",
      free: [
        { start: Date.parse("2037-01-06T02:30Z"), end: Date.parse("2037-01-06T09:30Z") },
        { start: Date.parse("2037-01-06T13:30Z"), end: Date.parse("2037-01-07T03:30Z") },
      ],
    });
    throw rollback;
  })).rejects.toBe(rollback);
});
