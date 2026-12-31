import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

test("M7 launch checks: health, robots.txt, legacy 301/308 redirects, security headers and ICS HTTP feed", async ({
  request,
}) => {
  if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
    throw new Error("A seeded development database is required.");
  }

  // 1. Health endpoint checks Postgres connectivity cleanly.
  const health = await request.get("/api/v1/health");
  expect(health.status()).toBe(200);
  expect(health.headers()["cache-control"]).toContain("no-store");
  expect(await health.json()).toEqual({ ok: true, db: "up" });

  // 2. robots.txt allows public pages, disallows private token/dashboard routes, points to sitemap.xml.
  const robotsRes = await request.get("/robots.txt");
  expect(robotsRes.status()).toBe(200);
  const robotsTxt = await robotsRes.text();
  expect(robotsTxt).toContain("Disallow: /dashboard");
  expect(robotsTxt).toContain("Disallow: /contract");
  expect(robotsTxt).toContain("Disallow: /rezervare");
  expect(robotsTxt).toContain("Disallow: /api/");
  expect(robotsTxt).toContain("Allow: /api/v1/og?");
  expect(robotsTxt).toContain("/sitemap.xml");

  // 3. Legacy WordPress permanent redirects.
  const roRedirect = await request.get("/artist/demo-orbita", { maxRedirects: 0 });
  expect([301, 308]).toContain(roRedirect.status());
  expect(roRedirect.headers()["location"]).toMatch(/\/artisti\/demo-orbita$/);

  const enRedirect = await request.get("/en/artist/demo-orbita", { maxRedirects: 0 });
  expect([301, 308]).toContain(enRedirect.status());
  expect(enRedirect.headers()["location"]).toMatch(/\/en\/artists\/demo-orbita$/);

  // 4. Security headers on public & private routes.
  const homeRes = await request.get("/artisti");
  expect(homeRes.status()).toBe(200);
  expect(homeRes.headers()["x-content-type-options"]).toBe("nosniff");
  expect(homeRes.headers()["x-frame-options"]).toBe("DENY");
  expect(homeRes.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(homeRes.headers()["permissions-policy"]).toContain("geolocation=()");

  const privateRes = await request.get("/rezervarile-mele");
  expect(privateRes.status()).toBe(200);
  expect(privateRes.headers()["referrer-policy"]).toBe("no-referrer");
  expect(privateRes.headers()["x-robots-tag"]).toContain("noindex");

  // 5. Outbound ICS HTTP endpoint returns RFC 5545 text/calendar with zero PII and 404 for unknown tokens.
  const unknownFeed = await request.get("/api/v1/calendar/unknown-token-0000000000000000/feed.ics");
  expect(unknownFeed.status()).toBe(404);

  const sql = postgres(process.env.DATABASE_URL);
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const tempUserId = randomUUID();
  const tempArtistId = randomUUID();
  const bookingId = randomUUID();
  const runId = randomUUID().slice(0, 8);

  try {
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO users (id, email, name, role, status)
        VALUES (${tempUserId}, ${`ics-e2e-${runId}@example.invalid`}, ${`ICS Artist ${runId}`}, 'artist', 'active')
      `;
      await tx`
        INSERT INTO artists (id, user_id, slug, display_name, created_by, is_public)
        VALUES (${tempArtistId}, ${tempUserId}, ${`ics-${runId}`}, ${`ICS Artist ${runId}`}, '00000000-0000-4000-8000-000000000001', false)
      `;
      await tx`
        INSERT INTO artist_settings (artist_id, ics_token_hash)
        VALUES (${tempArtistId}, ${tokenHash})
      `;
      const [{ sat }] = await tx<{ sat: string }[]>`
        SELECT ((now() AT TIME ZONE 'Europe/Bucharest')::date + 14)::text AS sat
      `;
      await tx`
        INSERT INTO bookings (
          id, reference, artist_id, client_name, client_email, client_phone,
          client_locale, event_date, location_city, location_venue, status, source
        ) VALUES (
          ${bookingId}, ${`ICS-${runId}`}, ${tempArtistId},
          'Private E2E Client', 'private-ics@example.invalid', '+40799111222', 'ro',
          ${sat}, 'Cluj-Napoca', 'Secret Venue 99', 'confirmed', 'admin'
        )
      `;
      const range = tx`tstzrange(
        (${sat}::date + time '18:00') AT TIME ZONE 'Europe/Bucharest',
        (${sat}::date + time '21:00') AT TIME ZONE 'Europe/Bucharest', '[)'
      )`;
      await tx`
        INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
        VALUES (${bookingId}, ${tempArtistId}, ${sat}, 'confirmed', ${range}, ${range})
      `;
    });

    const feedRes = await request.get(`/api/v1/calendar/${rawToken}/feed.ics`);
    expect(feedRes.status()).toBe(200);
    expect(feedRes.headers()["content-type"]).toContain("text/calendar");
    expect(feedRes.headers()["referrer-policy"]).toBe("no-referrer");
    const body = await feedRes.text();
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain(`ICS-${runId}`);
    expect(body).toContain("STATUS:CONFIRMED");
    expect(body).toContain("LOCATION:Cluj-Napoca");
    expect(body).not.toContain("Private E2E Client");
    expect(body).not.toContain("private-ics@example.invalid");
    expect(body).not.toContain("Secret Venue 99");
  } finally {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM booking_slots WHERE booking_id = ${bookingId}`;
      await tx`DELETE FROM bookings WHERE id = ${bookingId}`;
      await tx`DELETE FROM artist_settings WHERE artist_id = ${tempArtistId}`;
      await tx`DELETE FROM artists WHERE id = ${tempArtistId}`;
      await tx`DELETE FROM users WHERE id = ${tempUserId}`;
    });
    await sql.end();
  }
});
