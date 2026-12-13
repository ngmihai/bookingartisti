import { afterAll, expect, test } from "vitest";
import { connect } from "../../src/server/db";
import { loadProfile, saveProfile } from "../../src/server/profiles";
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
