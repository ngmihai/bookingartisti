import sharp from "sharp";
import { expect, test } from "vitest";
import { artistInitials } from "../../src/artist-initials";
import { inviteSchema, profileSchema } from "../../src/artist-schema";
import { preparePhoto } from "../../src/server/photo";

test("invitations normalize email addresses and accept only language-neutral slugs", () => {
  const invite = { email: " Demo@example.invalid ", displayName: " Demo ", slug: "studio-demo", locale: "ro" };
  expect(inviteSchema.parse(invite)).toMatchObject({ email: "demo@example.invalid", displayName: "Demo" });
  expect(inviteSchema.safeParse({ ...invite, slug: "artist/one" }).success).toBe(false);
  expect(inviteSchema.safeParse({ ...invite, locale: "fr" }).success).toBe(false);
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
