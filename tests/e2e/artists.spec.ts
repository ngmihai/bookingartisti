import {checkAgency} from "./agency-flow";
import { randomUUID } from "node:crypto";
import { access, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import sharp from "sharp";

// Deliver to an in-memory Mailpit-compatible inbox. Keep links out of traces,
// screenshots, assertion messages and the application's database.
test.use({ trace: "off", screenshot: "off", video: "off" });

test("invite, private draft, image, account theme and artist isolation", async ({ page, browser, request }) => {
  if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
    throw new Error("A seeded development database is required.");
  }
  const sql = postgres(process.env.DATABASE_URL);
  const slug = `studio-${randomUUID()}`;
  const email = `${slug}@example.invalid`;
  const adminEmail = `admin-${slug}@example.invalid`;
  const messages = new Map<string, string>();
  let failInvite = true;
  const mail = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { To, Text } = JSON.parse(body);
    if (failInvite && To[0].Email === email) {
      failInvite = false;
      res.writeHead(503).end();
      return;
    }
    messages.set(To[0].Email, Text);
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  await new Promise<void>((resolve) => mail.listen(38179, "127.0.0.1", resolve));

  async function readLink(recipient: string) {
    await expect.poll(() => messages.has(recipient)).toBe(true);
    const url = messages.get(recipient)?.match(/http:\/\/localhost:3100\/[^\s]+/)?.[0];
    messages.delete(recipient);
    if (!url) throw new Error("Missing sign-in link");
    return url;
  }

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light" });
  const artist = await mobile.newPage();
  try {
    await sql`
      INSERT INTO users (email, name, role, status) VALUES (${adminEmail}, 'Demo', 'admin', 'active')
    `;
    await page.goto("/en/dashboard");
    await expect(page).toHaveURL(/\/en\/login$/);
    const requestLink = async (to: string, target: Page = page) => {
      await target.getByLabel("Email address").fill(to);
      await target.getByRole("button", { name: "Email me a link" }).click();
      await expect(target.getByRole("status")).toContainText("inbox");
    };
    await requestLink(email);
    expect(messages.size).toBe(0);
    const before = await sql`SELECT id FROM users WHERE email = ${email}`;
    expect(before).toHaveLength(0);

    await page.reload();
    await requestLink(adminEmail);
    const adminLink = await readLink(adminEmail);
    // A mail scanner or another browser must not spend the admin's link.
    const manual = artist.getByRole("button", { name: "Sign in on this device", exact: true });
    await artist.goto(adminLink);
    await expect(manual).toBeVisible();
    await artist.reload();
    await expect(manual).toBeVisible();
    await artist.setViewportSize({ width: 320, height: 568 });
    await artist.getByRole("link", { name: "Română" }).click();
    await expect(artist.getByRole("button", { name: "Intră în cont" })).toBeInViewport({ ratio: 1 });
    expect(await artist.locator("html").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await artist.setViewportSize({ width: 390, height: 844 });
    await page.goto(adminLink);
    await expect(page.getByRole("heading", { name: "Artist roster" })).toBeVisible();
    await artist.reload();
    await expect(artist.getByRole("heading", { name: "Link invalid" })).toBeVisible();
    await expect(artist.locator("main button")).toHaveCount(0);
    if(process.env.TEST_AGENCY==="true")await checkAgency(page,request);
    await page.getByLabel("Display name").fill("Studio Demo");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Profile slug").fill(slug);
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("delivery failed");
    await page.getByRole("listitem").filter({ hasText: slug }).getByRole("button", { name: "Resend invitation" }).click();
    await expect(page.getByText("Invitation sent", { exact: true })).toBeVisible();
    const inviteLink = await readLink(email);
    await artist.goto(inviteLink);
    await expect(manual).toBeVisible();
    await manual.click();
    await expect(artist.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(artist.getByLabel("Display name")).toHaveValue("Studio Demo");
    // A normal request in the same mobile browser signs the artist in automatically.
    await artist.getByRole("button", { name: "Sign out" }).click();
    await expect(artist).toHaveURL(/\/en\/login$/);
    await sql`UPDATE users SET last_link_sent_at = NULL WHERE email = ${email}`;
    await requestLink(email, artist);
    const artistLink = await readLink(email);
    const otherTab = await page.context().newPage();
    await otherTab.goto(artistLink);
    await expect(otherTab.getByRole("button", { name: "Switch account" })).toBeVisible();
    await otherTab.close();
    await artist.goto(artistLink);
    await expect(artist.getByLabel("Display name")).toHaveValue("Studio Demo");
    await expect(artist.getByText("Missing Romanian bio")).toBeVisible();
    await expect(artist.getByText("Missing photo")).toBeVisible();
    const expiry = artist.getByLabel("New request expiry");
    await expect(expiry).toHaveValue("");
    await expiry.selectOption("48");
    expect(await artist.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await artist.getByRole("button", { name: "Save profile" }).click();
    await expect(artist.getByText("Profile saved", { exact: true })).toBeVisible();
    const [draft] = await sql`SELECT is_public FROM artists WHERE slug = ${slug}`;
    expect(draft.is_public).toBe(false);
    await artist.reload();
    await expect(expiry).toHaveValue("48");
    await expiry.selectOption("");
    await artist.getByLabel("Base city").fill("Brașov");
    await artist.getByLabel("Romanian bio").fill("Muzică pentru serile de vară.");
    await artist.getByLabel("English bio").fill("Music for summer evenings.");
    await artist.getByLabel("Jazz", { exact: true }).check();
    await artist.getByLabel("TikTok", { exact: true }).fill("https://tiktok.com/@studiodemo");
    await artist.getByLabel("Threads", { exact: true }).fill("https://threads.net/@studiodemo");
    await artist.getByLabel("X (Twitter)", { exact: true }).fill("https://x.com/studiodemo");
    await artist.getByLabel("Website", { exact: true }).fill("https://example.invalid/");
    await artist.getByRole("button", { name: /\+ Add another platform/ }).click();
    await artist.getByLabel("Platform name").fill("Bandcamp");
    await artist.getByLabel("Web address (URL)").fill("https://studiodemo.bandcamp.com");
    const buffer = await sharp({ create: { width: 300, height: 220, channels: 3, background: "#ff5023" } })
      .jpeg().toBuffer();
    await artist.locator("input[type=file][name=photo]:not([required])").setInputFiles({ name: "demo.jpg", mimeType: "image/jpeg", buffer });
    await expect(artist.getByLabel("Photo description")).toHaveJSProperty("required", true);
    await artist.getByLabel("Photo description").fill("Studio artwork");
    await artist.getByRole("button", { name: "Save profile" }).click();
    await expect(artist.getByText("Profile saved", { exact: true })).toBeVisible();
    await expect(artist.getByText("Missing photo")).toHaveCount(0);
    const [original] = await sql`
      SELECT m.id, m.storage_key FROM artist_media m JOIN artists a ON a.profile_image_id = m.id WHERE a.slug = ${slug}
    `;
    const path = `/api/v1/photos/${original.id}`;
    expect((await request.get(path)).status()).toBe(404);
    expect((await page.request.get(path)).status()).toBe(200);
    await artist.locator("input[type=file][name=photo]:not([required])").setInputFiles({ name: "replacement.jpg", mimeType: "image/jpeg", buffer });
    await artist.getByRole("button", { name: "Save profile" }).click();
    await expect(artist.getByText("Profile saved", { exact: true })).toBeVisible();
    expect((await artist.request.get(path)).status()).toBe(404);
    await expect(access(`.local-media/${original.storage_key}`)).rejects.toMatchObject({ code: "ENOENT" });
    await artist.reload();
    await expect(artist.getByLabel("Base city")).toHaveValue("Brașov");
    await expect(artist.getByLabel("Jazz", { exact: true })).toBeChecked();
    await expect(artist.getByLabel("TikTok", { exact: true })).toHaveValue("https://tiktok.com/@studiodemo");
    await expect(artist.getByLabel("Threads", { exact: true })).toHaveValue("https://threads.net/@studiodemo");
    await expect(artist.getByLabel("X (Twitter)", { exact: true })).toHaveValue("https://x.com/studiodemo");
    await expect(artist.getByLabel("Website", { exact: true })).toHaveValue("https://example.invalid/");
    await expect(artist.getByLabel("Platform name")).toHaveValue("Bandcamp");
    await expect(artist.getByLabel("Web address (URL)")).toHaveValue("https://studiodemo.bandcamp.com");
    await expect(artist.getByAltText("Studio artwork")).toHaveJSProperty("complete", true);
    expect(await artist.getByAltText("Studio artwork").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const galleryEditor = artist.locator("summary").filter({ hasText: "Gallery" });
    await galleryEditor.click();
    await artist.locator('input[name=photo][required]').setInputFiles({ name: "gallery.jpg", mimeType: "image/jpeg", buffer });
    await artist.getByLabel("Gallery caption").fill("Live photo");
    await artist.getByRole("button", { name: "Add public photo" }).click();
    const order = artist.getByRole("list", { name: "Gallery order" }).getByRole("listitem");
    await expect(order.first()).toContainText("Live photo");
    await artist.getByLabel("YouTube video link").fill("https://youtu.be/Demo1234_-0?si=discard");
    await artist.getByLabel("Video title (optional)").fill("Stage demo");
    await artist.getByRole("button", { name: "Add video" }).click();
    await expect(order.last()).toContainText("Stage demo");
    await artist.getByRole("button", { name: "Move up — Stage demo" }).click();
    await expect(order.first()).toContainText("Stage demo");
    await artist.reload();
    await galleryEditor.click();
    await expect(order.first()).toContainText("Stage demo");
    expect(await artist.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await galleryEditor.click();
    await artist.getByRole("button", { name: "Dark", exact: true }).click();
    await expect.poll(async () => {
      const [row] = await sql`SELECT theme_preference FROM users WHERE email = ${email}`;
      return row.theme_preference;
    }).toBe("dark");
    await expect(artist.locator("html")).toHaveClass("dark");
    const secondTab = await mobile.newPage();
    await secondTab.goto("/en/dashboard");
    await expect(secondTab.getByLabel("Base city")).toHaveValue("Brașov");
    await expect.soft(artist.locator("html")).toHaveClass("dark");
    await expect.soft(secondTab.locator("html")).toHaveClass("dark");
    await artist.getByRole("link", { name: "Română" }).click();
    await expect(artist.getByLabel("Oraș de bază")).toHaveValue("Brașov");
    await expect(artist.locator("html")).toHaveClass("dark");
    const [other] = await sql`SELECT id FROM artists WHERE slug = 'demo-ecou'`;
    const response = await artist.goto(`/en/dashboard/${other.id}`);
    expect(response?.status()).toBe(404);
    await expect(artist.getByText("Ecou Demo")).toHaveCount(0);
    await page.getByRole("link", { name: /Studio Demo/ }).filter({ hasText: slug }).click();
    await expect(page.getByLabel("English bio")).toHaveValue("Music for summer evenings.");
    await page.getByLabel("Base city").fill("Sibiu");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved", { exact: true })).toBeVisible();
    await secondTab.getByLabel("English bio").fill("Another edit");
    await secondTab.getByRole("button", { name: "Save profile" }).click();
    await expect(secondTab.getByRole("status")).toContainText("profile changed");
    await secondTab.close();
    await page.reload();
    await expect(page.getByLabel("Base city")).toHaveValue("Sibiu");
    await expect(page.getByLabel("English bio")).toHaveValue("Music for summer evenings.");
    await page.getByRole("button", { name: "Publish profile" }).click();
    await expect(page.getByRole("button", { name: "Move to draft" })).toBeVisible();
    await artist.goto(`/en/artists/${slug}`);
    const portrait = artist.getByRole("button", { name: /Open video gallery for Studio Demo/ });
    await expect(portrait).toHaveText("Video");
    await portrait.click();
    const viewer = artist.getByRole("dialog", { name: "Gallery" });
    await expect(viewer.getByRole("link", { name: /Watch on YouTube/ })).toHaveAttribute(
      "href", "https://www.youtube.com/watch?v=Demo1234_-0",
    );
    await expect(viewer.locator("iframe")).toHaveCount(0);
    await artist.keyboard.press("ArrowRight");
    await expect(viewer.getByAltText("Live photo")).toBeVisible();
    await page.getByRole("button", { name: "Move to draft" }).click();
    await expect(page.getByRole("button", { name: "Publish profile" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
    await page.goto("/en/dashboard");
    await expect(page).toHaveURL(/\/en\/login$/);

    // Matching browser cookies cannot revive an expired login link.
    await sql`UPDATE users SET last_link_sent_at = NULL WHERE email = ${adminEmail}`;
    await requestLink(adminEmail);
    const stale = await readLink(adminEmail);
    await sql`UPDATE auth_verifications SET expires_at = now() - interval '1 minute'
      WHERE identifier LIKE 'magic-link:%' AND value::jsonb->>'email' = ${adminEmail}`;
    await page.goto(stale);
    await expect(page.getByRole("heading", { name: "Invalid link" })).toBeVisible();
    await page.getByRole("link", { name: "Request a new link" }).click();
    await expect(page.getByLabel("Email address")).toBeVisible();
  } finally {
    mail.close();
    await mobile.close();
    const [created] = await sql`SELECT id FROM artists WHERE slug = ${slug}`;
    if (created) {
      const media = await sql.begin(async (tx) => {
        await tx`UPDATE artists SET profile_image_id = NULL WHERE id = ${created.id}`;
        await tx`DELETE FROM artist_genres WHERE artist_id = ${created.id}`;
        await tx`DELETE FROM artist_links WHERE artist_id = ${created.id}`;
        await tx`DELETE FROM artist_translations WHERE artist_id = ${created.id}`;
        await tx`DELETE FROM artist_settings WHERE artist_id = ${created.id}`;
        const rows = await tx`DELETE FROM artist_media WHERE artist_id = ${created.id} RETURNING storage_key`;
        await tx`DELETE FROM artists WHERE id = ${created.id}`;
        return rows;
      });
      for (const row of media) {
        if (/^[a-f0-9-]{36}\.webp$/.test(row.storage_key)) await rm(`.local-media/${row.storage_key}`, { force: true });
      }
    }
    if(process.env.TEST_AGENCY==="true"){
      await sql`delete from mcp_idempotency where proposal_id in (select id from mcp_proposals where user_id in (select id from users where email=${adminEmail}))`;
      await sql`delete from mcp_proposals where user_id in (select id from users where email=${adminEmail})`;
    }
    if(process.env.TEST_AGENCY==="true")await sql`delete from mcp_connections where user_id in (select id from users where email=${adminEmail})`;
    await sql`DELETE FROM users WHERE email IN (${email}, ${adminEmail})`;
    await sql.end();
  }
});
