import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import sharp from "sharp";

test("visitors can browse published artists, partial gig cities, pending days and cross-month intervals", async ({ page, request }, testInfo) => {
  if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
    throw new Error("A seeded development database is required.");
  }
  const sql = postgres(process.env.DATABASE_URL);
  const runId = randomUUID().slice(0, 8);
  const tempSlug = `pub-${runId}`;
  const tempUserId = randomUUID();
  const tempArtistId = randomUUID();
  const photoKey = `${randomUUID()}.webp`;
  const mediaId = randomUUID();
  const pendingBookingId = randomUUID();
  const altText = `Artist cover ${runId}`;

  try {
    const [live] = await sql<{ event_date: string }[]>`
      SELECT event_date::text FROM bookings WHERE reference = 'DEMO-LIVE'
    `;
    const [inquiry] = await sql<{ event_date: string }[]>`
      SELECT event_date::text FROM bookings WHERE reference = 'DEMO-INQUIRY'
    `;
    const [{ tomorrow }] = await sql<{ tomorrow: string }[]>`
      SELECT ((now() AT TIME ZONE 'Europe/Bucharest')::date + 1)::text AS tomorrow
    `;

    // Isolated temporary published artist with a real WebP photo and a pending day.
    const photoBuffer = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#fa5023" } })
      .webp().toBuffer();
    await mkdir(path.join(process.cwd(), ".local-media"), { recursive: true, mode: 0o700 });
    await writeFile(path.join(process.cwd(), ".local-media", photoKey), photoBuffer);

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO users (id, email, name, role, status)
        VALUES (${tempUserId}, ${`${tempSlug}@example.invalid`}, ${`Public ${runId}`}, 'artist', 'active')
      `;
      await tx`
        INSERT INTO artists (id, user_id, slug, display_name, created_by, is_public)
        VALUES (${tempArtistId}, ${tempUserId}, ${tempSlug}, ${`Public ${runId}`}, '00000000-0000-4000-8000-000000000001', true)
      `;
      await tx`INSERT INTO artist_settings (artist_id) VALUES (${tempArtistId})`;
      await tx`
        INSERT INTO artist_media (id, artist_id, kind, storage_key, width, height, alt_text, is_public)
        VALUES (${mediaId}, ${tempArtistId}, 'profile', ${photoKey}, 128, 128, ${altText}, true)
      `;
      await tx`UPDATE artists SET profile_image_id = ${mediaId} WHERE id = ${tempArtistId}`;
      await tx`
        INSERT INTO date_overrides (artist_id, event_date, kind)
        VALUES (${tempArtistId}, ${tomorrow}, 'available')
      `;
      await tx`
        INSERT INTO bookings (
          id, reference, artist_id, client_name, client_email, client_phone,
          client_locale, event_date, location_city, status, source
        ) VALUES (
          ${pendingBookingId}, ${`PEND-${runId}`}, ${tempArtistId},
          'Pending Client', 'pending@example.invalid', '0000000000', 'ro',
          ${tomorrow}, 'Sibiu', 'inquiry', 'admin'
        )
      `;
      const range = tx`tstzrange(
        (${tomorrow}::date + time '04:00') AT TIME ZONE 'Europe/Bucharest',
        ((${tomorrow}::date + 1) + time '04:00') AT TIME ZONE 'Europe/Bucharest', '[)'
      )`;
      await tx`
        INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
        VALUES (${pendingBookingId}, ${tempArtistId}, ${tomorrow}, 'inquiry', ${range}, ${range})
      `;
      await tx`
        INSERT INTO holds (booking_id, kind, expires_at)
        VALUES (${pendingBookingId}, 'inquiry', now() + interval '24 hours')
      `;
    });

    await page.goto("/artisti");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Artiști/);
    await expect(page.getByRole("link", { name: /Orbita Demo/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Ecou Demo/ })).toBeVisible();
    await expect(page.getByText("Client Demo")).toHaveCount(0);
    await page.getByAltText(altText).scrollIntoViewIfNeeded();
    await expect(page.getByAltText(altText)).toHaveJSProperty("complete", true);
    expect(await page.getByAltText(altText).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    // Unknown genre yields empty state and noindex metadata.
    await page.goto("/artisti?genre=nonexistent-genre");
    await expect(page.getByText(/Nu am găsit artiști/)).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

    expect((await page.goto("/artisti/missing-artist"))?.status()).toBe(404);

    // Inspect photo and pending day on the isolated artist.
    await page.goto(`/artisti/${tempSlug}?month=${tomorrow.slice(0, 7)}`);
    await expect(page.getByAltText(altText)).toHaveJSProperty("complete", true);
    const pendingDay = String(Number(tomorrow.slice(8)));
    await page.getByRole("button", { name: new RegExp(`^${pendingDay} În așteptare$`) }).click();
    await expect(page.getByRole("heading", { name: "Intră pe lista de așteptare" })).toBeVisible();
    await expect(page.getByText("Ești primul pe lista de așteptare")).toBeVisible();

    // Browse demo-orbita calendar, legend, timezone, partial day and cross-month selection persistence.
    await page.goto(`/artisti/demo-orbita?month=${live.event_date.slice(0, 7)}`);
    await expect(page.getByRole("navigation", { name: "Pași rezervare" })).toBeVisible();
    await expect(page.getByText("Orele sunt cele din România.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Legendă statusuri" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cererea ta" })).toHaveCount(0);
    const day = String(Number(live.event_date.slice(8)));
    await page.getByRole("button", { name: new RegExp(`^${day} Parțial`) }).click();
    await expect(page.getByText("Brașov")).toBeVisible();
    await expect(page.getByText("Client Demo")).toHaveCount(0);
    await page.getByRole("img", { name: /Programul zilei/ }).waitFor();
    await page.getByRole("button", { name: "1 h" }).first().click();
    await page.getByRole("button", { name: "Eveniment complet" }).first().click();
    await page.getByRole("button", { name: "Adaugă la cerere" }).first().click();
    await expect(page.getByRole("status")).toContainText("16:00");
    if (testInfo.project.name === "mobile") {
      await expect(page.getByRole("button", { name: /^Continuă/ })).toBeVisible();
      await page.getByRole("button", { name: /Vezi/ }).click();
      const sheet = page.getByRole("dialog", { name: "Cererea ta" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("heading", { name: "Cererea ta" })).toBeVisible();
      await sheet.getByRole("button", { name: "Închide cererea" }).click();
      await expect(sheet).toHaveCount(0);
    } else {
      await expect(page.getByRole("heading", { name: "Cererea ta" })).toBeVisible();
    }
    const liveMonth = live.event_date.slice(0, 7);
    await page.getByRole("link", { name: "Luna următoare" }).click();
    await expect(page).not.toHaveURL(new RegExp(`month=${liveMonth}$`));
    await expect(page.getByRole("status")).toContainText("16:00");
    await page.getByRole("link", { name: "Luna anterioară" }).click();
    await expect(page).toHaveURL(new RegExp(`month=${liveMonth}$`));
    await expect(page.getByRole("status")).toContainText("16:00");
    expect(await page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(new RegExp(`/en/artists/demo-orbita\\?month=${live.event_date.slice(0, 7)}`));
    await expect(page.getByText("Music for long evenings.")).toBeVisible();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);

    await page.goto(`/en/artists/demo-orbita?month=${inquiry.event_date.slice(0, 7)}`);
    const inquiryDay = String(Number(inquiry.event_date.slice(8)));
    await page.getByRole("button", { name: new RegExp(`^${inquiryDay} Available$`) }).click();
    await expect(page.getByText("Already booked")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add to request" }).first()).toBeVisible();

    // Adjacent-month days show real status, stay within a 5-row grid for 2027-02, and switch months when clicked.
    await page.goto("/artisti/demo-ecou?month=2027-02");
    await page.getByRole("button", { name: /6 martie Disponibil/i }).click();
    await expect(page).toHaveURL(/\/artisti\/demo-ecou\?month=2027-03$/);
    await expect(page.getByText(/Mutat la martie 2027/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /6 martie/i })).toBeVisible();

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const xml = await sitemap.text();
    expect(xml).toContain("/artisti");
    expect(xml).toContain("/en/artists");
    expect(xml).toContain("/artisti/demo-orbita");
    expect(xml).toContain("/en/artists/demo-orbita");
  } finally {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM holds WHERE booking_id = ${pendingBookingId}`;
      await tx`DELETE FROM booking_slots WHERE booking_id = ${pendingBookingId}`;
      await tx`DELETE FROM bookings WHERE id = ${pendingBookingId}`;
      await tx`DELETE FROM date_overrides WHERE artist_id = ${tempArtistId}`;
      await tx`UPDATE artists SET profile_image_id = NULL WHERE id = ${tempArtistId}`;
      await tx`DELETE FROM artist_media WHERE id = ${mediaId}`;
      await tx`DELETE FROM artist_settings WHERE artist_id = ${tempArtistId}`;
      await tx`DELETE FROM artists WHERE id = ${tempArtistId}`;
      await tx`DELETE FROM users WHERE id = ${tempUserId}`;
    });
    await rm(path.join(process.cwd(), ".local-media", photoKey), { force: true });
    await sql.end();
  }
});
