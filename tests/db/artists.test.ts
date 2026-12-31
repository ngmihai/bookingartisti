import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { loadMonthAvailability } from "../../src/server/booking/load-availability";
import { connect } from "../../src/server/db";
import { artistLinks, artistMedia, artistSettings, artistTranslations, artists, users } from "../../src/server/db/schema";
import { loadPublicPreview, loadPublicProfile } from "../../src/server/catalogue";
import { changeGallery, changePreview, loadProfile, saveProfile } from "../../src/server/profiles";
import { createArtist, listArtists } from "../../src/server/artists";
import { profileSchema } from "../../src/artist-schema";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}
const db = connect();
afterAll(() => db.$client.end());

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const artist = { id: "00000000-0000-4000-8000-000000000002", role: "artist" } as const;
const own = "00000000-0000-4000-8000-000000000011";
const other = "00000000-0000-4000-8000-000000000012";

test("artists can only load their own profile; only admins can browse or invite", async () => {
  expect(await listArtists(db, artist)).toEqual([]);
  expect((await listArtists(db, admin)).some((item) => item.id === other)).toBe(true);
  expect(await loadProfile(db, artist, own, "ro")).toMatchObject({ id: own });
  expect(await loadProfile(db, artist, other, "en")).toBeNull();
  expect(await loadProfile(db, admin, other, "en")).toMatchObject({ id: other });
  expect(await createArtist(db, artist, {
    email: "test@example.invalid", slug: "demo-guest", displayName: "Guest", locale: "ro",
  })).toBe("forbidden");
});

test("an artist cannot save another artist's draft or remove their data", async () => {
  const before = await loadProfile(db, admin, other, "ro");
  const input = profileSchema.parse({ displayName: "Test" });
  expect(await saveProfile(db, artist, other, before!.revision, input)).toBe("forbidden");
  expect(await loadProfile(db, admin, other, "ro")).toEqual(before);
});

test("photo description and existing genres are validated before changing a profile", async () => {
  const before = await loadProfile(db, admin, own, "en");
  const draft = profileSchema.parse({ displayName: "Test" });
  expect(await saveProfile(db, artist, own, before!.revision, draft, new File([""], "demo.png"))).toBe("missingAlt");
  const invalid = { ...draft, genres: [crypto.randomUUID()] };
  expect(await saveProfile(db, artist, own, before!.revision, invalid)).toBe("invalid");
  expect(await loadProfile(db, admin, own, "en")).toEqual(before);
});

test("an artist can set and reset minimum duration and request expiry on their own calendar", async () => {
  const userId = randomUUID();
  const artistId = randomUUID();
  const slug = `slot-${randomUUID().slice(0, 8)}`;
  await db.insert(users).values({
    id: userId,
    email: `${slug}@example.invalid`,
    name: "Slot Artist",
    role: "artist",
    status: "active",
  });
  await db.insert(artists).values({
    id: artistId,
    userId,
    slug,
    displayName: "Slot Artist",
    createdBy: admin.id,
  });
  await db.insert(artistSettings).values({ artistId });

  try {
    const scopedArtist = { id: userId, role: "artist" } as const;
    const before = await loadProfile(db, scopedArtist, artistId, "ro");
    expect(before).not.toBeNull();
    expect(before!.minGigMinutes).toBeNull();
    expect(before!.inquiryHours).toBeNull();
    const calendar = () => loadMonthAvailability(db, artistId, "2027-01");
    expect((await calendar())?.inquiryHours).toBe(before!.defaultInquiryHours);

    expect(await saveProfile(
      db,
      scopedArtist,
      artistId,
      before!.revision,
      profileSchema.parse({ displayName: before!.displayName, minGigMinutes: "120", inquiryHours: "72" }),
    )).toBe("saved");
    const updated = await loadProfile(db, scopedArtist, artistId, "ro");
    expect(updated!.minGigMinutes).toBe(120);
    expect(updated!.inquiryHours).toBe(72);
    expect((await calendar())?.inquiryHours).toBe(72);

    expect(await saveProfile(
      db,
      scopedArtist,
      artistId,
      updated!.revision,
      profileSchema.parse({ displayName: before!.displayName, minGigMinutes: "", inquiryHours: "" }),
    )).toBe("saved");
    const reset = await loadProfile(db, scopedArtist, artistId, "ro");
    expect(reset!.minGigMinutes).toBeNull();
    expect(reset!.inquiryHours).toBeNull();
    expect((await calendar())?.inquiryHours).toBe(before!.defaultInquiryHours);
  } finally {
    await db.delete(artistTranslations).where(eq(artistTranslations.artistId, artistId));
    await db.delete(artistSettings).where(eq(artistSettings.artistId, artistId));
    await db.delete(artists).where(eq(artists.id, artistId));
    await db.delete(users).where(eq(users.id, userId));
  }
});

test("extended social links, custom platforms, and 30s previews obey artist visibility", async () => {
  const userId = randomUUID();
  const artistId = randomUUID();
  const slug = `media-${randomUUID().slice(0, 8)}`;
  await db.insert(users).values({
    id: userId,
    email: `${slug}@example.invalid`,
    name: "Media Artist",
    role: "artist",
    status: "active",
  });
  await db.insert(artists).values({
    id: artistId,
    userId,
    slug,
    displayName: "Media Artist",
    createdBy: admin.id,
    isPublic: false,
  });
  await db.insert(artistSettings).values({ artistId });

  try {
    const scoped = { id: userId, role: "artist" } as const;
    const before = await loadProfile(db, scoped, artistId, "ro");
    expect(
      await saveProfile(
        db,
        scoped,
        artistId,
        before!.revision,
        profileSchema.parse({
          displayName: "Media Artist",
          tiktok: "https://tiktok.com/@media",
          threads: "https://threads.net/@media",
          x: "https://x.com/media",
          customLinks: [{ label: "Bandcamp", url: "https://media.bandcamp.com" }],
        }),
      ),
    ).toBe("saved");

    const afterLinks = await loadProfile(db, scoped, artistId, "ro");
    expect(afterLinks!.links.map((l) => [l.kind, l.label, l.url])).toEqual([
      ["tiktok", null, "https://tiktok.com/@media"],
      ["threads", null, "https://threads.net/@media"],
      ["x", null, "https://x.com/media"],
      ["other", "Bandcamp", "https://media.bandcamp.com"],
    ]);

    const wav = Buffer.alloc(128);
    wav.write("RIFF", 0);
    wav.write("WAVE", 8);
    const previewFile = new File([wav], "sample.wav", { type: "audio/wav" });
    const uploaded = await changePreview(db, scoped, artistId, afterLinks!.revision, { action: "set", file: previewFile });
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok || !uploaded.preview) throw new Error("Expected preview");

    // Draft artist preview stays hidden from anonymous public readers.
    expect(await loadPublicPreview(db, uploaded.preview.id)).toBeNull();

    // Once published, public profile and preview endpoint resolve it cleanly.
    await db.update(artists).set({ isPublic: true }).where(eq(artists.id, artistId));
    const pub = await loadPublicProfile(db, slug, "ro");
    expect(pub?.preview).toMatchObject({ id: uploaded.preview.id, kind: "audio_preview" });
    expect(pub?.links.some((l) => l.kind === "other" && l.label === "Bandcamp")).toBe(true);
    expect(await loadPublicPreview(db, uploaded.preview.id)).not.toBeNull();

    // Remove preview cleanly.
    const removed = await changePreview(db, scoped, artistId, afterLinks!.revision + 1, { action: "remove" });
    expect(removed.ok).toBe(true);
    expect(await loadPublicPreview(db, uploaded.preview.id)).toBeNull();
  } finally {
    await db.delete(artistMedia).where(eq(artistMedia.artistId, artistId));
    await db.delete(artistLinks).where(eq(artistLinks.artistId, artistId));
    await db.delete(artistTranslations).where(eq(artistTranslations.artistId, artistId));
    await db.delete(artistSettings).where(eq(artistSettings.artistId, artistId));
    await db.delete(artists).where(eq(artists.id, artistId));
    await db.delete(users).where(eq(users.id, userId));
  }
});


test("gallery edits are scoped, revision checked and published in mixed media order", async () => {
  const artistId = randomUUID();
  const userId = randomUUID();
  const slug = `gallery-${artistId}`;
  const scoped = { id: userId, role: "artist" } as const;
  const video = { action: "video", url: "https://youtu.be/Demo1234_-0?si=discard" } as const;
  await db.insert(users).values({ id: userId, email: `${slug}@example.invalid`, name: "Test", role: "artist", status: "active" });
  try {
    const [row] = await db.insert(artists).values({
      id: artistId, userId, slug, displayName: "Test", createdBy: admin.id, isPublic: false,
    }).returning();
    const revision = row.profileRevision;
    const [photo] = await db.insert(artistMedia).values({
      artistId, kind: "gallery", storageKey: "test.webp", altText: "Stage", sort: 0, isPublic: true,
    }).returning();
    expect(await changeGallery(db, artist, artistId, revision, video)).toBe(false);
    expect(await changeGallery(db, scoped, artistId, revision, video)).toBe(true);
    expect(await loadPublicProfile(db, slug, "en")).toBeNull();
    await db.update(artists).set({ isPublic: true }).where(eq(artists.id, artistId));
    const gallery = async () => (await loadPublicProfile(db, slug, "en"))!.gallery;
    const canonical = "https://www.youtube.com/watch?v=Demo1234_-0";
    expect(await gallery()).toMatchObject([{ id: photo.id, url: null }, { url: canonical }]);
    expect(await changeGallery(db, scoped, artistId, revision + 1, { ...video, url: canonical })).toBe(false);
    const down = { action: "down", mediaId: photo.id } as const;
    expect(await changeGallery(db, scoped, artistId, revision, down)).toBe(false);
    expect(await changeGallery(db, scoped, artistId, revision + 1, down)).toBe(true);
    const [first, second] = await gallery();
    expect([first.url, second.id]).toEqual([canonical, photo.id]);
    for (const i of [1, 2, 3]) {
      const url = `https://youtu.be/Demo1234_-${i}`;
      expect(await changeGallery(db, scoped, artistId, revision + 1 + i, { ...video, url })).toBe(i < 3);
    }
    await db.update(artistMedia).set({ isPublic: false }).where(eq(artistMedia.id, photo.id));
    expect(await changeGallery(db, scoped, artistId, revision + 4, { action: "remove", mediaId: first.id })).toBe(true);
    expect((await gallery()).map(item => item.url)).toEqual([
      "https://www.youtube.com/watch?v=Demo1234_-1",
      "https://www.youtube.com/watch?v=Demo1234_-2",
    ]);
  } finally {
    await db.delete(artistMedia).where(eq(artistMedia.artistId, artistId));
    await db.delete(artists).where(eq(artists.id, artistId));
    await db.delete(users).where(eq(users.id, userId));
  }
});
