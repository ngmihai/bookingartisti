import { and, eq, sql } from "drizzle-orm";
import {
  artistEventTypes,eventTypes,artistGenres, artists, artistSettings, artistTranslations, availabilityRules, bookings, bookingSlots,
  genres, holds, users,
} from "../src/server/db/schema";
import { databaseTask } from "./database-task";

const adminId = "00000000-0000-4000-8000-000000000001";
const performers = [
  {
    id: "00000000-0000-4000-8000-000000000011",
    userId: "00000000-0000-4000-8000-000000000002",
    slug: "demo-orbita",
    displayName: "Orbita Demo",
    baseCity: "Cluj-Napoca",
    whatsappPhone: "+40700000011",
    genre: "jazz",
    bioRo: "Muzică pentru serile lungi.",
    bioEn: "Music for long evenings.",
  },
  {
    id: "00000000-0000-4000-8000-000000000012",
    userId: "00000000-0000-4000-8000-000000000003",
    slug: "demo-ecou",
    displayName: "Ecou Demo",
    baseCity: "Iași",
    whatsappPhone: "+40700000012",
    genre: "folk",
    bioRo: "Cântece pentru curți și săli mici.",
    bioEn: "Songs for courtyards and small halls.",
  },
];

if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Seeding requires ALLOW_DEMO_DATA=true on a development or test database.");
}

void databaseTask("Seed", async (db) => {
  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: adminId, email: "admin@example.invalid", name: "Admin Demo", role: "admin", status: "active", emailVerified: true,
    }).onConflictDoUpdate({
      target: users.id,
      set: { emailVerified: true },
    });

    for (const performer of performers) {
      await tx.insert(users).values({
        id: performer.userId, name: performer.displayName, email: `${performer.slug}@example.invalid`,
        role: "artist", status: "active", emailVerified: true,
      }).onConflictDoUpdate({
        target: users.id,
        set: { emailVerified: true },
      });
      await tx.insert(artists).values({
        id: performer.id, userId: performer.userId, slug: performer.slug,
        displayName: performer.displayName, baseCity: performer.baseCity,
        artistType: performer.genre==="jazz"?"live_band":"solo_vocalist", featuredRank: performer.genre==="jazz"?1:2,
        whatsappPhone: performer.whatsappPhone, createdBy: adminId, isPublic: true,
      }).onConflictDoUpdate({
        target: artists.id,
        set: {
          displayName: performer.displayName, baseCity: performer.baseCity,
          artistType: performer.genre==="jazz"?"live_band":"solo_vocalist", featuredRank: performer.genre==="jazz"?1:2,
          whatsappPhone: performer.whatsappPhone, isPublic: true,
        },
      });
      await tx.insert(artistSettings).values({ artistId: performer.id }).onConflictDoNothing();
      for (const [locale, bio] of [["ro", performer.bioRo], ["en", performer.bioEn]] as const) {
        await tx.insert(artistTranslations).values({ artistId: performer.id, locale, bio }).onConflictDoUpdate({
          target: [artistTranslations.artistId, artistTranslations.locale], set: { bio },
        });
      }
      const [event]=await tx.select({id:eventTypes.id}).from(eventTypes).where(eq(eventTypes.key,performer.genre==="jazz"?"wedding":"baptism"));
      if(event)await tx.insert(artistEventTypes).values({artistId:performer.id,eventTypeId:event.id}).onConflictDoNothing();
      const [genre] = await tx.select({ id: genres.id }).from(genres).where(eq(genres.key, performer.genre));
      if (genre) {
        await tx.insert(artistGenres).values({ artistId: performer.id, genreId: genre.id }).onConflictDoNothing();
      }
      await tx.insert(availabilityRules).values({
        id: performer.id, artistId: performer.id, weekday: 6, isAvailable: true,
        windowStart: "16:00", windowEnd: "23:00",
      }).onConflictDoNothing();
    }

    // Two upcoming Saturdays, built from Bucharest calendar dates, not elapsed hours.
    const today = sql`(now() AT TIME ZONE 'Europe/Bucharest')::date`;
    const saturday = sql`(${today} + 6 - extract(isodow FROM ${today})::int)`;
    const artistId = performers[0].id;
    // Refresh the later fixture first so moving forward a week never collides
    // with the previous inquiry's blocked range.
    for (const [reference, status, days] of [
      ["DEMO-INQUIRY", "inquiry", 21],
      ["DEMO-LIVE", "confirmed", 14],
    ] as const) {
      const eventDate = sql`${saturday} + ${days}::int`;
      const timeline = {
        inquirySentAt: sql`now()`,
        artistConfirmedAt: status === "confirmed" ? sql`now()` : null,
      };
      const [booking] = await tx.insert(bookings).values({
        reference, status, artistId, source: "admin", clientLocale: "ro",
        clientName: "Client Demo", clientEmail: "client@example.invalid",
        canonicalEmail: "client@example.invalid",
        clientPhone: "+40700000000", normalizedPhone: "+40700000000",
        locationCity: "Brașov", eventDate, ...timeline,
      }).onConflictDoUpdate({
        target: bookings.reference,
        set: { eventDate, ...timeline },
        setWhere: and(eq(bookings.artistId, artistId), eq(bookings.status, status)),
      }).returning({ id: bookings.id, eventDate: bookings.eventDate });
      if (!booking) continue;

      const range = sql`tstzrange(
        (${booking.eventDate}::date + time '18:00') AT TIME ZONE 'Europe/Bucharest',
        (${booking.eventDate}::date + time '20:00') AT TIME ZONE 'Europe/Bucharest', '[)'
      )`;
      const slot = { eventDate: booking.eventDate, eventRange: range, blockedRange: range };
      const updated = await tx.update(bookingSlots).set(slot).where(eq(bookingSlots.bookingId, booking.id));
      if (!updated.count) {
        await tx.insert(bookingSlots).values({ bookingId: booking.id, artistId, status, ...slot });
      }
      if (status === "inquiry") {
        const expiresAt = sql`now() + (SELECT make_interval(hours => inquiry_hours) FROM global_settings)`;
        await tx.insert(holds).values({ bookingId: booking.id, kind: "inquiry", expiresAt }).onConflictDoUpdate({
          target: holds.bookingId, targetWhere: sql`${holds.releasedAt} IS NULL`, set: { expiresAt },
        });
      }
    }
  });
});
