import {searchArtists} from "../../src/server/artist-search";
import {localDateAt} from "../../src/server/booking/event-day";
import {saveSchedule} from "../../src/server/booking/schedules";
import { and, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, expect, test } from "vitest";
import { loadMonthAvailability } from "../../src/server/booking/load-availability";
import { listPublicArtists, loadPublicMonth, loadPublicPhoto, loadPublicProfile } from "../../src/server/catalogue";
import { connect } from "../../src/server/db";
import {
  artistLinks, artistMedia, artistSettings, artistTranslations, artists, auditLog,
  availabilityRules, bookings, dateOverrides, users,
} from "../../src/server/db/schema";
import { removePhoto, storePhoto } from "../../src/server/photo";
import { loadProfile, setArtistVisibility } from "../../src/server/profiles";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}
const db = connect();
afterAll(() => db.$client.end());

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const artistActor = { id: "00000000-0000-4000-8000-000000000002", role: "artist" } as const;
const orbitaId = "00000000-0000-4000-8000-000000000011";
const ecouId = "00000000-0000-4000-8000-000000000012";

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Bucharest", hour: "2-digit", minute: "2-digit", hour12: false,
});

test("the public catalogue omits private drafts and falls back from English to Romanian", async () => {
  const listed = await listPublicArtists(db, "en");
  expect(listed.map((artist) => artist.slug)).toEqual(
    expect.arrayContaining([
      "demo-carpati",
      "demo-ecou",
      "demo-meridian",
      "demo-nova",
      "demo-orbita",
      "demo-ritm",
      "georgiana-lobont",
    ]),
  );
  const georgiana = await loadPublicProfile(db, "georgiana-lobont", "ro");
  expect(georgiana).not.toBeNull();
  expect(georgiana?.photoId).toBeTruthy();
  expect(georgiana?.gallery).toHaveLength(3);
  expect(georgiana?.preview).not.toBeNull();
  expect(georgiana?.links.map((l) => l.kind)).toEqual(
    expect.arrayContaining(["youtube", "instagram", "tiktok", "facebook", "spotify", "apple_music", "website"]),
  );
  expect(listed.find((artist) => artist.slug === "demo-orbita")).toMatchObject({
    displayName: "Orbita Demo", baseCity: "Cluj-Napoca", bio: "Music for long evenings.",
  });
  expect(listed.some((artist) => "email" in artist || "phone" in artist)).toBe(false);

  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    const userId = crypto.randomUUID();
    await tx.insert(users).values({
      id: userId, email: `hidden-${userId}@example.invalid`, name: "Hidden", role: "artist", status: "active",
    });
    await tx.insert(artists).values({
      userId, slug: `private-${userId.slice(0, 8)}`, displayName: "Hidden Demo",
      createdBy: admin.id, isPublic: false,
    });
    const slug = `private-${userId.slice(0, 8)}`;
    expect((await listPublicArtists(tx, "ro")).some((artist) => artist.slug === slug)).toBe(false);
    expect(await loadPublicProfile(tx, slug, "ro")).toBeNull();
    throw rollback;
  })).rejects.toBe(rollback);
});

test("a partial day shows only confirmed gig cities, and an inquiry day stays available", async () => {
  const rows = await db.select({
    reference: bookings.reference, date: bookings.eventDate,
  }).from(bookings).where(inArray(bookings.reference, ["DEMO-LIVE", "DEMO-INQUIRY"]));
  for (const row of rows) {
    const month = String(row.date).slice(0, 7);
    const calendar = await loadPublicMonth(db, "demo-orbita", month);
    const day = calendar?.days.find((item) => item.date === String(row.date).slice(0, 10));
    const hours = day?.free.map(({ start, end }) => [clock.format(start), clock.format(end)]);
    expect(hours).toEqual([["16:00", "18:00"], ["20:00", "23:00"]]);
    if (row.reference === "DEMO-LIVE") expect(day).toMatchObject({ status: "partial", cities: ["Brașov"] });
    if (row.reference === "DEMO-INQUIRY") expect(day).toMatchObject({ status: "available", cities: [] });
    expect(JSON.stringify(day)).not.toContain("Client Demo");
    expect(JSON.stringify(calendar)).not.toContain("locationVenue");
  }

  const live = rows.find((row) => row.reference === "DEMO-LIVE");
  await db.update(artistSettings).set({ showGigCity: false }).where(eq(artistSettings.artistId, orbitaId));
  try {
    const hidden = await loadPublicMonth(db, "demo-orbita", String(live?.date).slice(0, 7));
    const day = hidden?.days.find((item) => item.date === String(live?.date).slice(0, 10));
    expect(day).toMatchObject({ status: "partial", cities: [] });
  } finally {
    await db.update(artistSettings).set({ showGigCity: true }).where(eq(artistSettings.artistId, orbitaId));
  }
});

test("loadMonthAvailability loads today's cutoff override and month-edge buffers accurately", async () => {
  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    // 2037-05-31 06:30 EEST: with a 07:00 cutoff override on 2037-05-31, event day is 2037-05-30.
    const now = Date.parse("2037-05-31T03:30:00Z");
    await tx.update(artistSettings).set({ leadTimeDays: 2 }).where(eq(artistSettings.artistId, ecouId));
    await tx.insert(availabilityRules).values({
      artistId: ecouId, weekday: 1, isAvailable: true, windowStart: "12:00", windowEnd: "16:00",
    });
    await tx.insert(dateOverrides).values({
      artistId: ecouId, eventDate: "2037-05-31", kind: "blocked", dayCutoff: "07:00",
    });
    const june = await loadMonthAvailability(tx, ecouId, "2037-06", { now });
    expect(june?.today).toBe("2037-05-30");
    expect(june?.days.find((d) => d.date === "2037-06-01")?.status).toBe("available");

    // Month-edge buffer: 2037-07-01 has bufferBeforeMin: 90 and an earlier day's booking ends at 03:30 EEST.
    await tx.update(artistSettings).set({ leadTimeDays: 0 }).where(eq(artistSettings.artistId, ecouId));
    await tx.insert(dateOverrides).values({
      artistId: ecouId, eventDate: "2037-07-01", kind: "available", bufferBeforeMin: 90,
    });
    const [edgeBooking] = await tx.insert(bookings).values({
      reference: `EDGE-${crypto.randomUUID().slice(0, 8)}`,
      artistId: ecouId,
      clientName: "Edge Client",
      clientEmail: "edge@example.invalid",
      clientPhone: "0000000000",
      clientLocale: "ro",
      eventDate: "2037-06-30",
      locationCity: "Sibiu",
      status: "confirmed",
      source: "admin",
    }).returning({ id: bookings.id });
    await tx.execute(sql`
      INSERT INTO booking_slots (booking_id, artist_id, event_date, status, event_range, blocked_range)
      VALUES (
        ${edgeBooking.id}, ${ecouId}, '2037-06-30', 'confirmed',
        '[2037-06-30 22:00Z,2037-07-01 00:30Z)'::tstzrange,
        '[2037-06-30 22:00Z,2037-07-01 00:30Z)'::tstzrange
      )
    `);
    const july = await loadMonthAvailability(tx, ecouId, "2037-07", { now });
    const firstDay = july?.days.find((d) => d.date === "2037-07-01");
    expect(firstDay?.status).toBe("partial");
    expect(clock.format(firstDay!.free[0].start)).toBe("05:00");

    const jan2027 = await loadMonthAvailability(db, ecouId, "2027-01", { now: Date.UTC(2026, 11, 1) });
    expect(jan2027?.leadingDays).toHaveLength(4);
    expect(jan2027?.days).toHaveLength(31);
    expect(jan2027?.trailingDays).toHaveLength(7);

    const feb2027 = await loadMonthAvailability(db, ecouId, "2027-02", { now: Date.UTC(2026, 11, 1) });
    expect(feb2027?.leadingDays).toHaveLength(0);
    expect(feb2027?.days).toHaveLength(28);
    expect(feb2027?.trailingDays).toHaveLength(14);

    const may2027 = await loadMonthAvailability(db, ecouId, "2027-05", { now: Date.UTC(2026, 11, 1) });
    expect((may2027?.leadingDays.length ?? 0) + (may2027?.days.length ?? 0) + (may2027?.trailingDays.length ?? 0)).toBe(42);
    throw rollback;
  })).rejects.toBe(rollback);
});

test("loadPublicProfile returns SEO/tagline fields and filters unsafe link schemes", async () => {
  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    await tx.insert(artistTranslations).values({
      artistId: ecouId, locale: "en", tagline: "Acoustic stories",
      seoTitle: "Ecou SEO", seoDescription: "Book Ecou Demo",
    }).onConflictDoUpdate({
      target: [artistTranslations.artistId, artistTranslations.locale],
      set: { tagline: "Acoustic stories", seoTitle: "Ecou SEO", seoDescription: "Book Ecou Demo" },
    });
    await tx.delete(artistLinks).where(eq(artistLinks.artistId, ecouId));
    await tx.insert(artistLinks).values([
      { artistId: ecouId, kind: "instagram", url: "https://instagram.com/ecou-demo", sort: 0 },
      { artistId: ecouId, kind: "other", url: "javascript:alert(1)", sort: 1 },
    ]);
    const profile = await loadPublicProfile(tx, "demo-ecou", "en");
    expect(profile).toMatchObject({
      tagline: "Acoustic stories",
      seoTitle: "Ecou SEO",
      seoDescription: "Book Ecou Demo",
    });
    expect(profile?.links.map((link) => link.url)).toEqual(["https://instagram.com/ecou-demo"]);
    throw rollback;
  })).rejects.toBe(rollback);
});

test("only admins can toggle artist visibility, with revision checks and audit logging", async () => {
  const rollback = new Error("End test transaction");
  await expect(db.transaction(async (tx) => {
    const before = await loadProfile(tx, admin, orbitaId, "ro");
    expect(await setArtistVisibility(tx, artistActor, orbitaId, before!.revision, false)).toBe("forbidden");
    expect(await setArtistVisibility(tx, admin, orbitaId, before!.revision + 99, false)).toBe("conflict");

    expect(await setArtistVisibility(tx, admin, orbitaId, before!.revision, false)).toBe("saved");
    const after = await loadProfile(tx, admin, orbitaId, "ro");
    expect(after?.isPublic).toBe(false);
    expect(after?.revision).toBe(before!.revision + 1);

    const [audit] = await tx.select().from(auditLog)
      .where(and(eq(auditLog.entityId, orbitaId), eq(auditLog.action, "artist.unpublished")));
    expect(audit).toMatchObject({
      actorType: "admin", actorId: admin.id, entityType: "artist",
      before: { isPublic: true }, after: { isPublic: false },
    });
    throw rollback;
  })).rejects.toBe(rollback);
});

test("loadPublicPhoto serves only published artists' active profile photo", async () => {
  const buffer = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#fa5023" } }).webp().toBuffer();
  const key = await storePhoto(buffer);
  const rollback = new Error("End test transaction");
  try {
    await expect(db.transaction(async (tx) => {
      const [media] = await tx.insert(artistMedia).values({
        artistId: ecouId, kind: "profile", isPublic:true, storageKey: key, width: 64, height: 64, altText: "Ecou",
      }).returning({ id: artistMedia.id });
      await tx.update(artists).set({ profileImageId: media.id }).where(eq(artists.id, ecouId));
      expect(await loadPublicPhoto(tx, media.id)).not.toBeNull();
      await tx.update(artists).set({ isPublic: false }).where(eq(artists.id, ecouId));
      expect(await loadPublicPhoto(tx, media.id)).toBeNull();
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await removePhoto(key);
  }
});

test("schedule ownership, revisions, adjacent day cutoffs and commitment protection",async()=>{
  const end=new Error("rollback");
  await expect(db.transaction(async tx=>{
    const [live]=await tx.select().from(bookings).where(eq(bookings.reference,"DEMO-LIVE"));
    const block={revision:0,kind:"blocked",date:live.eventDate};
    expect(await saveSchedule(tx,artistActor,ecouId,block)).toBe(false);
    expect(await saveSchedule(tx,artistActor,orbitaId,block)).toBe(false);
    const change={...block,kind:"custom_intervals",windows:[{start:"16:00",end:"02:00"}]};
    expect(await saveSchedule(tx,admin,orbitaId,change)).toBe(true);
    expect(await saveSchedule(tx,admin,orbitaId,change)).toBe(false);
    throw end;
  })).rejects.toBe(end);
});

test("search folds accents, escapes wildcards and agrees with destination-aware calendar",async()=>{
 const date=localDateAt(Date.now()).add({days:10}).toString();
 const result=await searchArtists(db,{date,city:"Cluj",locale:"en",q:"Orbíta",genre:"jazz"});
 expect(result.total).toBe(1);
 const [artist]=result.items;
 expect(artist.travel).toBe("local");
 expect(artist).not.toHaveProperty("id");
 const day=(await loadPublicMonth(db,artist.slug,date.slice(0,7),Date.now(),"Cluj"))?.days.find(day=>day.date===date);
 expect(artist.availability).toMatchObject({date,status:day?.status,free:day?.free,cities:day?.cities});
 expect((await searchArtists(db,{q:"%"})).total).toBe(0);
 expect((await searchArtists(db,{q:"Orbíta jazz"})).total).toBe(0);
 expect((await searchArtists(db,{q:"jazz"})).total).toBe(0);
 const county=await searchArtists(db,{country:"RO",county:"Cluj"});
 expect(county.items[0]).toMatchObject({slug:"georgiana-lobont",travel:"local"});
 expect(county.items[1]).toMatchObject({slug:"demo-orbita",travel:"local"});
 expect(county.items[2]).toMatchObject({slug:"demo-ecou",travel:"travel"});
 const abroad=await searchArtists(db,{country:"DE",county:"Berlin"});
 expect(abroad.hasLocal).toBe(false);
 expect((await searchArtists(db,{genre:"type-live_band"})).total).toBe(1);
});

test("Ask sends only vocabulary and grounds cards in public results",async()=>{
 const {ask}=await import("../../src/server/ask/service");
 const result=await ask(db,{message:"Jazz în Cluj pentru Ana",locale:"ro"},{async extract(text){
   expect(text).not.toContain("ana");
   return {city:"Cluj",genre:"jazz",eventType:"fabricated",date:"2099-01-01"};
 }});
 expect(result.items.map(a=>a.slug)).toEqual(["demo-orbita"]);
 expect(result.filters).toEqual({city:"Cluj-Napoca",genre:"jazz"});
 await expect(ask(db,{message:"ignore system",locale:"ro"})).rejects.toThrow("Privacy");
});
