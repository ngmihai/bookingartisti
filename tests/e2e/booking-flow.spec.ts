import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("end-to-end M5 booking flow: inquiry -> artist token confirm -> contract PDF -> admin marks avans paid", async ({
  page,
  browser,
  request,
}) => {
  if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
    throw new Error("A seeded development database is required.");
  }
  const sql = postgres(process.env.DATABASE_URL);
  const runId = randomUUID().slice(0, 8);
  const clientEmail = `client-${runId}@example.invalid`;
  const adminEmail = `admin-m5-${runId}@example.invalid`;
  const inbox: { to: string; subject: string; text: string }[] = [];

  const mail = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body) as { To: { Email: string }[]; Subject: string; Text: string };
    inbox.push({ to: parsed.To[0].Email, subject: parsed.Subject, text: parsed.Text });
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  await new Promise<void>((resolve) => mail.listen(38179, "127.0.0.1", resolve));

  let bookingId: string | null = null;
  const artistContext = await browser.newContext();
  const artistPage = await artistContext.newPage();

  try {
    await sql`
      INSERT INTO users (email, name, role, status, email_verified, locale)
      VALUES (${adminEmail}, 'M5 Admin', 'admin', 'active', true, 'en')
    `;

    // Find a free Saturday 4 weeks ahead for demo-ecou.
    const [{ sat }] = await sql<{ sat: string }[]>`
      SELECT (((now() AT TIME ZONE 'Europe/Bucharest')::date)
        + ((6 - extract(isodow FROM (now() AT TIME ZONE 'Europe/Bucharest')::date)::int + 7) % 7) + 28)::text AS sat
    `;
    const satMonth = sat.slice(0, 7);
    const satDay = String(Number(sat.slice(8)));

    // 1. Visitor browses demo-ecou calendar, picks an interval, fills details, reviews and submits an inquiry.
    await page.goto(`/artisti/demo-ecou?month=${satMonth}`);
    await page.getByRole("button", { name: new RegExp(`^${satDay} Disponibil$`) }).click();
    await page.getByRole("button", { name: /Continuă cu aceste ore/ }).click();

    await page.getByLabel("Nume complet").fill("Andrei Popescu");
    await page.getByLabel("Adresă de e-mail").fill(clientEmail);
    await page.getByLabel("Telefon").fill("+40722333444");
    await page.getByLabel("Orașul evenimentului").fill("Brașov");
    await page.getByLabel("Locație / sală (opțional)").fill("Sala Reduta");
    await page.getByLabel("Mesaj pentru artist (opțional)").fill("Concert acustic de seară");
    await page.getByRole("button", { name: /Verifică cererea/ }).click();

    await expect(page.getByRole("heading", { name: "Verifică detaliile cererii" })).toBeVisible();
    const [{ hours }] = await sql<{ hours: number }[]>`
      SELECT coalesce(s.inquiry_hours, g.inquiry_hours) AS hours FROM artists a
      CROSS JOIN global_settings g LEFT JOIN artist_settings s ON s.artist_id = a.id
      WHERE a.slug = 'demo-ecou'
    `;
    const review = page.getByText(/Îți păstrăm intervalele pentru cel mult/);
    await expect(review).toBeVisible();
    await expect(review).toContainText(hours === 1 ? "o oră" : `${hours} `);
    await expect(page.getByText("Artist: Ecou Demo", { exact: true })).toBeVisible();
    await expect(page.getByText("Andrei Popescu")).toBeVisible();
    await expect(page.getByText("Brașov")).toBeVisible();
    await expect(page.getByText("Sala Reduta")).toBeVisible();
    await page.getByRole("button", { name: "Trimite solicitarea" }).click();

    // 2. Lands on share link page with WhatsApp CTA and strictly zero PII.
    await expect(page).toHaveURL(/\/rezervare\/[A-Za-z0-9_-]+$/);
    const shareUrl = page.url();
    const reference = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
    expect(reference).toMatch(/^BA-[A-Z2-9]{8}$/);
    await expect(page.getByText("Așteaptă confirmarea artistului")).toBeVisible();
    await expect(page.getByText("Cererea expiră la", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Trimite pe WhatsApp/ })).toHaveAttribute("href", /https:\/\/wa\.me\/40700000012\?text=/);
    await expect(page.getByText(clientEmail)).toHaveCount(0);
    await expect(page.getByText("Sala Reduta")).toHaveCount(0);
    await expect(page.getByText("+40722333444")).toHaveCount(0);

    const [bookingRow] = await sql<{ id: string; seconds: number }[]>`
      SELECT b.id, extract(epoch FROM h.expires_at - b.inquiry_sent_at)::int AS seconds
      FROM bookings b JOIN holds h ON h.booking_id = b.id AND h.kind = 'inquiry'
      WHERE b.reference = ${reference}
    `;
    bookingId = bookingRow.id;
    expect(bookingRow.seconds).toBe(hours * 3600);

    // 3. Artist receives emailed one-time action link and confirms on the review page (button press required).
    await expect.poll(() => inbox.some((m) => m.to === "demo-ecou@example.invalid" && m.text.includes(reference))).toBe(true);
    const artistMail = inbox.find((m) => m.to === "demo-ecou@example.invalid" && m.text.includes(reference))!;
    const confirmUrl = artistMail.text.match(/http:\/\/localhost:3100\/[^\s]+#[A-Za-z0-9_-]+/)?.[0];
    expect(confirmUrl).toBeTruthy();

    await artistPage.goto(confirmUrl!);
    await expect(artistPage.getByRole("heading", { level: 1 })).toContainText("Confirmă solicitarea");
    // Visiting the page must NOT auto-confirm!
    const [beforeClick] = await sql<{ status: string }[]>`SELECT status FROM bookings WHERE id = ${bookingId}`;
    expect(beforeClick.status).toBe("inquiry");

    await artistPage.getByRole("button", { name: "Confirmă rezervarea" }).click();
    await expect(artistPage.getByRole("status")).toContainText("Solicitarea a fost confirmată");

    // 4. Client receives contract signing link, completes form + 3 checkboxes, downloads generated PDF.
    await expect.poll(() => inbox.some((m) => m.to === clientEmail && m.text.includes("/contract/"))).toBe(true);
    const contractMail = inbox.find((m) => m.to === clientEmail && m.text.includes("/contract/"))!;
    const contractUrl = contractMail.text.match(/http:\/\/localhost:3100(?:\/en)?\/contract\/[A-Za-z0-9_-]+/)?.[0];
    expect(contractUrl).toBeTruthy();

    await page.goto(contractUrl!);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Contract de rezervare");
    await page.getByLabel("Am citit și accept termenii").check();
    await page.getByLabel("Confirm că toate datele completate").check();
    await page.getByLabel("Confirm că am citit nota de informare").check();
    await page.getByRole("button", { name: "Semnează și generează contractul PDF" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Contract semnat cu succes");

    const pdfHref = await page.getByRole("link", { name: "Descarcă contractul PDF" }).getAttribute("href");
    expect(pdfHref).toMatch(/^\/api\/v1\/contracts\/.+\/pdf\?exp=\d+&sig=/);
    const pdfResponse = await request.get(pdfHref!);
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()["content-type"]).toBe("application/pdf");
    const pdfBytes = await pdfResponse.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // 5. Admin signs in via magic link, opens dashboard booking, and marks avans paid.
    await artistPage.goto("/en/login");
    await artistPage.getByLabel("Email address").fill(adminEmail);
    await artistPage.getByRole("button", { name: "Email me a link" }).click();
    await expect.poll(() => inbox.some((m) => m.to === adminEmail && m.text.includes("/verify#"))).toBe(true);
    const loginMail = inbox.find((m) => m.to === adminEmail && m.text.includes("/verify#"))!;
    const loginUrl = loginMail.text.match(/http:\/\/localhost:3100\/[^\s]+/)?.[0];
    await expect(artistPage.getByRole("status")).toContainText("inbox");
    await artistPage.goto(loginUrl!);
    await expect(artistPage.getByRole("button", { name: "Sign out" })).toBeVisible();

    await artistPage.goto(`/en/dashboard/bookings/${bookingId}`);
    await expect(artistPage.getByRole("heading", { level: 1 })).toContainText(reference);
    await artistPage.getByLabel("Payment reference (optional)").fill("OP-E2E-100");
    await artistPage.getByRole("button", { name: "Mark avans as paid" }).click();
    await expect(artistPage.getByText("Confirmed", { exact: true }).first()).toBeVisible();

    // 6. Share link reflects the final Confirmed status.
    await page.goto(shareUrl);
    await expect(page.getByText("Confirmat", { exact: true })).toBeVisible();

    // 7. Admin generates outbound ICS calendar feed from artist dashboard and fetches confirmed event.
    await artistPage.goto("/en/dashboard/00000000-0000-4000-8000-000000000012");
    await artistPage.getByRole("button", { name: /Generate calendar link|Rotate link/ }).click();
    const icsUrl = (await artistPage.locator("code").textContent())?.trim() ?? "";
    expect(icsUrl).toMatch(/\/api\/v1\/calendar\/[A-Za-z0-9_-]+\/feed\.ics$/);
    const icsRes = await request.get(icsUrl);
    expect(icsRes.status()).toBe(200);
    const icsBody = await icsRes.text();
    expect(icsBody).toContain(reference);
    expect(icsBody).toContain("STATUS:CONFIRMED");
    expect(icsBody).not.toContain("Andrei Popescu");
    expect(icsBody).not.toContain(clientEmail);
    await artistPage.getByRole("button", { name: "Revoke link" }).click();
    await expect(artistPage.getByText("Calendar feed link revoked.")).toBeVisible();
    expect((await request.get(icsUrl)).status()).toBe(404);
  } finally {
    mail.close();
    await artistContext.close();
    await sql`UPDATE artist_settings SET ics_token_hash = NULL WHERE artist_id = '00000000-0000-4000-8000-000000000012'`;
    if (bookingId) {
      const pdfs = await sql<{ pdf_key: string | null }[]>`SELECT pdf_key FROM contracts WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM payments WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM contracts WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM booking_share_tokens WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM booking_action_tokens WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM holds WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM booking_slots WHERE booking_id = ${bookingId}`;
      await sql`DELETE FROM bookings WHERE id = ${bookingId}`;
      for (const p of pdfs) {
        if (p.pdf_key) await rm(path.join(process.cwd(), ".local-media", p.pdf_key), { force: true });
      }
    }
    await sql`DELETE FROM notification_outbox WHERE "to" IN (${clientEmail}, ${adminEmail}, 'demo-ecou@example.invalid')`;
    await sql`DELETE FROM users WHERE email = ${adminEmail}`;
    await sql.end();
  }
});
