import postgres from "postgres";
import { afterAll, expect, test } from "vitest";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Set DATABASE_URL and ALLOW_DEMO_DATA=true for a seeded test database.");
}
const sql = postgres(process.env.DATABASE_URL);
afterAll(() => sql.end());

test("the seed includes a partial day and a live inquiry inside weekly availability", async () => {
  const rows = await sql`
    SELECT b.status, count(*)::int AS slots
    FROM bookings b
    JOIN booking_slots s ON s.booking_id = b.id
    JOIN availability_rules r ON r.artist_id = b.artist_id AND r.is_available
      AND r.weekday = extract(isodow FROM s.event_date)
    LEFT JOIN holds h ON h.booking_id = b.id AND h.released_at IS NULL
    WHERE b.reference IN ('DEMO-LIVE', 'DEMO-INQUIRY')
      AND ((b.status = 'confirmed' AND b.artist_confirmed_at >= b.inquiry_sent_at)
        OR (b.status = 'inquiry' AND h.kind = 'inquiry' AND h.expires_at > now()))
      AND lower(s.event_range) >= (s.event_date + r.window_start) AT TIME ZONE 'Europe/Bucharest'
      AND upper(s.event_range) < (s.event_date + r.window_end) AT TIME ZONE 'Europe/Bucharest'
    GROUP BY b.status ORDER BY b.status::text
  `;
  expect([...rows]).toEqual([{ status: "confirmed", slots: 1 }, { status: "inquiry", slots: 1 }]);
});

test("the database rejects overlap with a buffer but permits touching and released slots", async () => {
  const rollback = new Error("End test transaction");
  await expect(sql.begin(async (tx) => {
    const [booking] = await tx`SELECT id, artist_id FROM bookings WHERE reference = 'DEMO-INQUIRY'`;
    const addSlot = (connection: postgres.TransactionSql, start: string, end: string, blockedEnd: string) =>
      connection`
        INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
        VALUES (${booking.id}, ${booking.artist_id}, '2040-01-07', 'inquiry',
                tstzrange(${start}, ${end}, '[)'), tstzrange(${start}, ${blockedEnd}, '[)'))
      `;
    await addSlot(tx, "2040-01-07 16:00Z", "2040-01-07 17:00Z", "2040-01-07 17:30Z");
    await expect(tx.savepoint((sp) =>
      addSlot(sp, "2040-01-07 17:00Z", "2040-01-07 18:00Z", "2040-01-07 18:00Z"),
    )).rejects.toMatchObject({ code: "23P01", constraint_name: "booking_slots_no_overlap" });
    await addSlot(tx, "2040-01-07 17:30Z", "2040-01-07 18:30Z", "2040-01-07 18:30Z");
    await tx`UPDATE bookings SET status = 'expired' WHERE id = ${booking.id}`;
    const expired = await tx`
      SELECT status FROM booking_slots WHERE booking_id = ${booking.id} AND status <> 'expired'
    `;
    expect(expired).toHaveLength(0);
    const replacement = await tx`
      INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
      SELECT id, artist_id, '2040-01-07', status,
             '[2040-01-07 16:00Z,2040-01-07 17:00Z)', '[2040-01-07 16:00Z,2040-01-07 17:00Z)'
      FROM bookings WHERE reference = 'DEMO-LIVE' AND artist_id = ${booking.artist_id}
    `;
    expect(replacement.count).toBe(1);
    throw rollback;
  })).rejects.toBe(rollback);
});

test("audit records cannot be modified or removed", async () => {
  for (const action of ["UPDATE", "DELETE"] as const) {
    await expect(sql.begin(async (tx) => {
      const [record] = await tx`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, request_id)
        VALUES ('system', 'test', 'booking', gen_random_uuid(), gen_random_uuid()) RETURNING id
      `;
      if (action === "UPDATE") await tx`UPDATE audit_log SET action = 'changed' WHERE id = ${record.id}`;
      else await tx`DELETE FROM audit_log WHERE id = ${record.id}`;
    })).rejects.toMatchObject({ code: "42501" });
  }
});
