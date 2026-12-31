import sharp from "sharp";
import { expect, test } from "vitest";
import { artistInitials } from "../../src/artist-initials";
import { inviteSchema, profileSchema } from "../../src/artist-schema";
import { conciergeSchema } from "../../src/concierge-schema";
import { encodeShortlist } from "../../src/shortlist-url";
import { parseShortlistSlugs, searchSchema } from "../../src/search-schema";
import { preparePhoto } from "../../src/server/photo";
import { inspectPreviewBuffer } from "../../src/server/preview";

test("invitations normalize email addresses and accept only language-neutral slugs", () => {
  const invite = { email: " Demo@example.invalid ", displayName: " Demo ", slug: "studio-demo", locale: "ro" };
  expect(inviteSchema.parse(invite)).toMatchObject({ email: "demo@example.invalid", displayName: "Demo" });
  expect(inviteSchema.safeParse({ ...invite, slug: "artist/one" }).success).toBe(false);
  expect(inviteSchema.safeParse({ ...invite, locale: "fr" }).success).toBe(false);
});

test("request expiry distinguishes inheritance from omitted and invalid values", () => {
  const draft = { displayName: "Orbita" };
  expect(profileSchema.parse(draft).inquiryHours).toBeUndefined();
  expect(profileSchema.parse({ ...draft, inquiryHours: "" }).inquiryHours).toBeNull();
  expect(profileSchema.parse({ ...draft, inquiryHours: "48" }).inquiryHours).toBe(48);
  expect(profileSchema.parse({ ...draft, inquiryHours: 168 }).inquiryHours).toBe(168);
  for (const inquiryHours of [true, "0", "-1", "1.5", "169", "abc"]) {
    expect(profileSchema.safeParse({ ...draft, inquiryHours }).success).toBe(false);
  }
});

test("a private draft needs only a nonblank name, while links must be web URLs", () => {
  const draft = { displayName: "Orbita" };
  expect(profileSchema.safeParse(draft).success).toBe(true);
  expect(profileSchema.parse(draft).minGigMinutes).toBeNull();
  expect(profileSchema.parse({ ...draft, minGigMinutes: "" }).minGigMinutes).toBeNull();
  expect(profileSchema.parse({ ...draft, minGigMinutes: "120" }).minGigMinutes).toBe(120);
  expect(profileSchema.safeParse({ ...draft, minGigMinutes: "45" }).success).toBe(false);
  expect(profileSchema.safeParse({ ...draft, minGigMinutes: "0" }).success).toBe(false);
  expect(profileSchema.safeParse({ ...draft, minGigMinutes: "900" }).success).toBe(false);
  expect(profileSchema.safeParse({ displayName: " " }).success).toBe(false);
  expect(profileSchema.safeParse({ ...draft, website: "mailto:artist@example.invalid" }).success).toBe(false);
  expect(profileSchema.safeParse({ ...draft, website: "https://example.invalid/" }).success).toBe(true);
});

test("artist initials build adaptive 2-to-4 character acronyms for fallback avatars", () => {
  expect(artistInitials("Orbita")).toBe("OR");
  expect(artistInitials("Ecou Demo")).toBe("ED");
  expect(artistInitials("Trupa Ecou Demo")).toBe("TED");
  expect(artistInitials("Orchestra Simfonică Stat Cluj Napoca")).toBe("OSSC");
  expect(artistInitials("Ștefan cel Mare")).toBe("ȘCM");
  expect(artistInitials("   ")).toBe("?");
});

test("an avatar is auto-oriented, squared, re-encoded as WebP and stripped of EXIF", async () => {
  const jpeg = await sharp({ create: { width: 900, height: 700, channels: 3, background: "red" } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  expect((await sharp(jpeg).metadata()).exif).toBeDefined();
  const upload = new File([new Uint8Array(jpeg)], "demo.jpg", { type: "image/jpeg" });
  const photo = await preparePhoto(upload);
  expect(photo).not.toBeNull();
  const metadata = await sharp(photo!).metadata();
  expect(metadata).toMatchObject({ format: "webp", width: 512, height: 512 });
  expect(metadata.exif).toBeUndefined();
  expect(metadata.orientation).toBeUndefined();
});

test("empty, oversized, mismatched and unreadable images do not reach storage", async () => {
  const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "blue" } }).png().toBuffer();
  for (const content of ["", "not a photo", new Uint8Array(png), new Uint8Array(4 * 1024 * 1024 + 1)]) {
    expect(await preparePhoto(new File([content], "demo.jpg", { type: "image/jpeg" }))).toBeNull();
  }
});

test("extended social links and repeatable custom platforms are validated cleanly", () => {
  const parsed = profileSchema.parse({
    displayName: "Orbita",
    tiktok: "https://tiktok.com/@orbita",
    facebook: "https://facebook.com/orbita",
    threads: "https://threads.net/@orbita",
    x: "https://x.com/orbita",
    apple_music: "https://music.apple.com/artist/orbita",
    soundcloud: "https://soundcloud.com/orbita",
    customLinks: [{ label: "Bandcamp", url: "https://orbita.bandcamp.com" }],
  });
  expect(parsed.tiktok).toBe("https://tiktok.com/@orbita");
  expect(parsed.customLinks).toEqual([{ label: "Bandcamp", url: "https://orbita.bandcamp.com" }]);
  expect(
    profileSchema.safeParse({
      displayName: "Orbita",
      customLinks: [{ label: "Bandcamp", url: "javascript:alert(1)" }],
    }).success,
  ).toBe(false);
  expect(
    profileSchema.safeParse({
      displayName: "Orbita",
      customLinks: [{ label: "", url: "https://orbita.bandcamp.com" }],
    }).success,
  ).toBe(false);
});

test("preview magic bytes accept valid audio/video headers and reject bogus payloads", () => {
  const wav = Buffer.alloc(64);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  expect(inspectPreviewBuffer(wav, "audio/wav")).toMatchObject({ ext: "wav", mime: "audio/wav", kind: "audio_preview" });

  const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
  expect(inspectPreviewBuffer(mp3, "audio/mpeg")).toMatchObject({ ext: "mp3", mime: "audio/mpeg", kind: "audio_preview" });

  const mp4 = Buffer.alloc(16);
  mp4.write("ftyp", 4);
  mp4.write("isom", 8);
  expect(inspectPreviewBuffer(mp4, "video/mp4")).toMatchObject({ ext: "mp4", mime: "video/mp4", kind: "video_preview" });

  expect(inspectPreviewBuffer(Buffer.from("not media data"))).toBeNull();
  expect(inspectPreviewBuffer(Buffer.alloc(0))).toBeNull();
  expect(inspectPreviewBuffer(Buffer.alloc(4 * 1024 * 1024 + 1))).toBeNull();
});

test("shortlist query parameter and concierge schema validate cleanly", () => {
  expect(searchSchema.parse({ shortlist: "demo-orbita,demo-ecou" }).shortlist).toBe("demo-orbita,demo-ecou");
  expect(parseShortlistSlugs("demo-orbita,demo-ecou,demo-orbita")).toEqual(["demo-orbita", "demo-ecou"]);
  expect(searchSchema.safeParse({ shortlist: "bad slug!" }).success).toBe(false);
  const shared = encodeShortlist("demo-orbita,demo-ecou");
  expect(shared).not.toMatch(/orbita|ecou/i);
  expect(parseShortlistSlugs(searchSchema.parse({shortlist:shared}).shortlist)).toEqual(["demo-orbita", "demo-ecou"]);
  for (const invalid of ["v1.", "v1.%", encodeShortlist("a b"), encodeShortlist("a,".repeat(10)+"a")]) {
    expect(searchSchema.safeParse({shortlist:invalid}).success).toBe(false);
  }

  expect(
    conciergeSchema.safeParse({
      clientName: "Maria Pop",
      clientEmail: "maria@example.invalid",
      clientPhone: "+40722111222",
      eventDate: "2027-06-12",
      location: "Cluj-Napoca",
      details: "Nuntă ~120 invitați, muzică live.",
      locale: "ro",
    }).success,
  ).toBe(true);
  expect(
    conciergeSchema.safeParse({
      clientName: "M",
      clientEmail: "not-an-email",
      clientPhone: "12",
      details: "hi",
    }).success,
  ).toBe(false);
});
