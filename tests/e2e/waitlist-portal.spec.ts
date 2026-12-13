import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

test.use({ trace: "off", screenshot: "off", video: "off" });

const cronSecret = process.env.E2E_CRON_SECRET || "e2e-test-cron-secret-bookingartisti";

test("end-to-end M6 waitlist flow, cron sweep auth, offer claim and My Bookings client portal", async ({
  page,
  request,
}) => {
  if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
    throw new Error("A seeded development database is required.");
  }
  const sql = postgres(process.env.DATABASE_URL);
  const runId = randomUUID().slice(0, 8);
  const wlEmail = `wl-e2e-${runId}@example.invalid`;
  const tempArtistId = "00000000-0000-4000-8000-000000000012"; // demo-ecou
  const initialBookingId = randomUUID();
  let claimedBookingId: string | null = null;
  let waitlistEntryId: string | null = null;
  const inbox: { to: string; subject: string; text: string }[] = [];

  const mail = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body) as { To: { Email: string }[]; Subject: string; Text: string };
    inbox.push({ to: parsed.To[0].Email, subject: parsed.Subject, text: parsed.Text });
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  await new Promise<void>((resolve) => mail.listen(38179, "127.0.0.1", resolve));

  try {
    // 1. Verify cron endpoints reject unauthenticated callers (401).
    expect((await request.get("/api/v1/cron/sweep")).status()).toBe(401);
    expect((await request.get("/api/v1/cron/retention")).status()).toBe(401);
    expect((await request.get("/api/v1/cron/sweep", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);

    // 2. Seed an inquiry blocking the full Saturday 6 weeks ahead on demo-ecou so the date is 'pending'.
    const [{ sat }] = await sql<{ sat: string }[]>`
      SELECT (((now() AT TIME ZONE 'Europe/Bucharest')::date)
        + ((6 - extract(isodow FROM (now() AT TIME ZONE 'Europe/Bucharest')::date)::int + 7) % 7) + 42)::text AS sat
    `;
    const satMonth = sat.slice(0, 7);
    const satDay = String(Number(sat.slice(8)));

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO bookings (
          id, reference, artist_id, client_name, client_email, client_phone,
          client_locale, event_date, location_city, status, source, inquiry_sent_at
        ) VALUES (
          ${initialBookingId}, ${`WLHOLD-${runId}`}, ${tempArtistId},
          'First Holder', 'holder-e2e@example.invalid', '+40700000900', 'ro',
          ${sat}, 'Iași', 'inquiry', 'web', now()
        )
      `;
      const range = tx`tstzrange(
        (${sat}::date + time '16:00') AT TIME ZONE 'Europe/Bucharest',
        (${sat}::date + time '23:00') AT TIME ZONE 'Europe/Bucharest', '[)'
      )`;
      await tx`
        INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
        VALUES (${initialBookingId}, ${tempArtistId}, ${sat}, 'inquiry', ${range}, ${range})
      `;
      await tx`
        INSERT INTO holds (booking_id, kind, expires_at)
        VALUES (${initialBookingId}, 'inquiry', now() + interval '12 hours')
      `;
    });

    // 3. Visitor opens demo-ecou, selects the pending day, and joins the waiting list.
    await page.goto(`/artisti/demo-ecou?month=${satMonth}`);
    await page.getByRole("button", { name: new RegExp(`^${satDay} În așteptare$`) }).click();
    await expect(page.getByText("Ești primul pe lista de așteptare")).toBeVisible();

    await page.getByLabel("Nume complet").fill("Elena Munteanu");
    await page.getByLabel("Adresă de e-mail").fill(wlEmail);
    await page.getByLabel("Telefon").fill("+40722444555");
    await page.getByRole("button", { name: "Înscrie-mă pe lista de așteptare" }).click();
    await expect(page.getByText("Verifică e-mailul pentru a activa poziția")).toBeVisible();

    const [entry] = await sql<{ id: string }[]>`
      SELECT id FROM waitlist_entries WHERE client_email = ${wlEmail}
    `;
    waitlistEntryId = entry.id;

    // 4. Visitor verifies email via the one-time #token page (button press required!).
    await expect.poll(() => inbox.some((m) => m.to === wlEmail && m.text.includes("/lista-asteptare/confirma#"))).toBe(true);
    const verifyMail = inbox.find((m) => m.to === wlEmail && m.text.includes("/lista-asteptare/confirma#"))!;
    const verifyUrl = verifyMail.text.match(/http:\/\/localhost:3100\/[^\s]+#[A-Za-z0-9_-]+/)?.[0];
    expect(verifyUrl).toBeTruthy();

    await page.goto(verifyUrl!);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Confirmare listă de așteptare");
    await page.getByRole("button", { name: "Confirmă înscrierea" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Poziție confirmată");

    // 5. Force initial hold past expiry and trigger /api/v1/cron/sweep with CRON_SECRET!
    await sql`UPDATE holds SET expires_at = now() - interval '5 minutes' WHERE booking_id = ${initialBookingId}`;
    const sweepRes = await request.get("/api/v1/cron/sweep", {
      headers: { authorization: `Bearer ${cronSecret}` },
    });
    expect(sweepRes.status()).toBe(200);
    const sweepBody = await sweepRes.json() as { ok: boolean; expiredHolds: number; promotedWaitlist: number };
    expect(sweepBody.ok).toBe(true);
    expect(sweepBody.expiredHolds).toBeGreaterThanOrEqual(1);
    expect(sweepBody.promotedWaitlist).toBeGreaterThanOrEqual(1);

    // 6. Visitor receives waitlist offer email and claims the released interval.
    await expect.poll(() => inbox.some((m) => m.to === wlEmail && m.text.includes("/lista-asteptare/revendica#"))).toBe(true);
    const offerMail = inbox.find((m) => m.to === wlEmail && m.text.includes("/lista-asteptare/revendica#"))!;
    const claimUrl = offerMail.text.match(/http:\/\/localhost:3100\/[^\s]+#[A-Za-z0-9_-]+/)?.[0];
    expect(claimUrl).toBeTruthy();

    await page.goto(claimUrl!);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Revendică intervalul eliberat");
    await page.getByLabel("Orașul evenimentului").fill("Sibiu");
    await page.getByLabel("Locație / sală (opțional)").fill("Centrul Cultural");
    await page.getByRole("button", { name: "Revendică și trimite solicitarea" }).click();

    await expect(page).toHaveURL(/\/rezervare\/[A-Za-z0-9_-]+$/);
    const reference = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
    expect(reference).toMatch(/^BA-[A-Z2-9]{8}$/);
    const [claimedBooking] = await sql<{ id: string }[]>`SELECT id FROM bookings WHERE reference = ${reference}`;
    claimedBookingId = claimedBooking.id;

    // 7. Client visits "Rezervările mele" (My Bookings), sees recent device tracking link,
    //    requests an email lookup link, opens it, and sees their booking & claimed waitlist entry.
    await page.getByRole("link", { name: "Rezervările mele" }).click();
    await expect(page).toHaveURL(/\/rezervarile-mele$/);
    await expect(page.getByText(reference)).toBeVisible();

    await page.getByLabel("Adresă de e-mail").fill(wlEmail);
    await page.getByRole("button", { name: "Trimite linkul de acces" }).click();
    await expect(page.getByText("Verifică-ți căsuța de e-mail")).toBeVisible();

    await expect.poll(() => inbox.some((m) => m.to === wlEmail && m.text.includes("/rezervarile-mele#"))).toBe(true);
    const portalMail = inbox.find((m) => m.to === wlEmail && m.text.includes("/rezervarile-mele#"))!;
    const portalUrl = portalMail.text.match(/http:\/\/localhost:3100\/[^\s]+#[A-Za-z0-9_-]+/)?.[0];
    expect(portalUrl).toBeTruthy();

    await page.goto(portalUrl!);
    await expect(page.getByText(`Rezervările pentru ${wlEmail}`)).toBeVisible();
    await expect(page.getByRole("heading", { name: reference })).toBeVisible();
    await expect(page.getByText("Revendicat")).toBeVisible();

    // 8. Verify authorized retention endpoint runs cleanly.
    const retRes = await request.get("/api/v1/cron/retention", {
      headers: { authorization: `Bearer ${cronSecret}` },
    });
    expect(retRes.status()).toBe(200);
    expect((await retRes.json() as { ok: boolean }).ok).toBe(true);
  } finally {
    mail.close();
    if (waitlistEntryId) {
      await sql`DELETE FROM waitlist_entries WHERE id = ${waitlistEntryId}`;
    }
    const ids = [initialBookingId, ...(claimedBookingId ? [claimedBookingId] : [])];
    for (const id of ids) {
      await sql`DELETE FROM booking_share_tokens WHERE booking_id = ${id}`;
      await sql`DELETE FROM booking_action_tokens WHERE booking_id = ${id}`;
      await sql`DELETE FROM holds WHERE booking_id = ${id}`;
      await sql`DELETE FROM booking_slots WHERE booking_id = ${id}`;
      await sql`DELETE FROM bookings WHERE id = ${id}`;
    }
    await sql`DELETE FROM client_portal_tokens WHERE email = ${wlEmail}`;
    await sql`DELETE FROM notification_outbox WHERE "to" IN (${wlEmail}, 'holder-e2e@example.invalid', 'demo-ecou@example.invalid')`;
    await sql.end();
  }
});
