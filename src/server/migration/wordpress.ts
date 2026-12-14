import { Temporal } from "@js-temporal/polyfill";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { emailSchema } from "../../artist-schema";
import { localInstant } from "../booking/event-day";
import { type DbOrTx, isExclusionViolation, toRangeSql } from "../booking/helpers";
import {
  artistGenres,
  artistLinks,
  artists,
  artistSettings,
  artistTranslations,
  auditLog,
  availabilityRules,
  bookings,
  bookingSlots,
  eventTypes,
  genres,
  users,
} from "../db/schema";

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const wpArtistSchema = z.object({
  email: emailSchema,
  slug: z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  displayName: z.string().trim().min(1).max(100),
  baseCity: z.string().trim().max(120).optional(),
  whatsappPhone: z.string().trim().max(32).optional(),
  isPublic: z.boolean().default(false),
  bioRo: z.string().trim().max(5000).optional(),
  bioEn: z.string().trim().max(5000).optional(),
  taglineRo: z.string().trim().max(300).optional(),
  taglineEn: z.string().trim().max(300).optional(),
  genres: z.array(z.string().trim().toLowerCase().min(1).max(60)).max(20).default([]),
  links: z.array(z.object({
    kind: z.enum(["instagram", "youtube", "spotify", "website", "other"]),
    url: z.httpUrl().max(2048),
  })).max(10).default([]),
  weeklyRules: z.array(z.object({
    weekday: z.int32().min(1).max(7),
    isAvailable: z.boolean().default(true),
    windowStart: clockTime,
    windowEnd: clockTime,
  })).max(21).default([]),
});

const wpBookingSchema = z.object({
  reference: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/),
  artistSlug: z.string().trim().toLowerCase().min(1).max(80),
  eventDate: z.iso.date(),
  startTime: clockTime,
  endTime: clockTime,
  locationCity: z.string().trim().min(2).max(120),
  locationVenue: z.string().trim().max(200).optional(),
  eventTypeKey: z.string().trim().toLowerCase().max(60).optional(),
  clientName: z.string().trim().min(2).max(120),
  clientEmail: emailSchema,
  clientPhone: z.string().trim().min(7).max(32),
  clientLocale: z.enum(["ro", "en"]).default("ro"),
  status: z.enum(["confirmed"]).default("confirmed"),
});

export const wpExportSchema = z.object({
  artists: z.array(wpArtistSchema).max(500).default([]),
  bookings: z.array(wpBookingSchema).max(5000).default([]),
});

export type WordPressExport = z.infer<typeof wpExportSchema>;

export function resolveBucharestSlotRange(eventDate: string, startTime: string, endTime: string) {
  const date = Temporal.PlainDate.from(eventDate);
  const start = localInstant(date, startTime);
  const crossesMidnight = Temporal.PlainTime.compare(endTime, startTime) <= 0;
  const end = localInstant(crossesMidnight ? date.add({ days: 1 }) : date, endTime);
  if (end <= start) throw new RangeError("Slot end must be after start");
  return { start, end };
}

export type ImportWordPressSummary = {
  dryRun: boolean;
  artistsCreated: number;
  artistsUpdated: number;
  bookingsImported: number;
  bookingsSkippedExisting: number;
  bookingsSkippedMissingArtist: string[];
  bookingOverlaps: string[];
};

export async function importWordPressExport(
  db: DbOrTx,
  raw: unknown,
  options: { adminId: string; dryRun?: boolean; requestId?: string },
): Promise<ImportWordPressSummary> {
  const data = wpExportSchema.parse(raw);
  const dryRun = Boolean(options.dryRun);
  const requestId = options.requestId ?? crypto.randomUUID();

  // Pre-validate all Bucharest time ranges before opening any write transaction.
  const resolvedBookings = data.bookings.map((b) => ({
    ...b,
    range: resolveBucharestSlotRange(b.eventDate, b.startTime, b.endTime),
  }));

  if (dryRun) {
    return {
      dryRun: true,
      artistsCreated: data.artists.length,
      artistsUpdated: 0,
      bookingsImported: resolvedBookings.length,
      bookingsSkippedExisting: 0,
      bookingsSkippedMissingArtist: [],
      bookingOverlaps: [],
    };
  }

  let artistsCreated = 0;
  let artistsUpdated = 0;
  let bookingsImported = 0;
  let bookingsSkippedExisting = 0;
  const bookingsSkippedMissingArtist: string[] = [];
  const bookingOverlaps: string[] = [];

  const allGenreRows = await db.select({ id: genres.id, key: genres.key }).from(genres);
  const genreByKey = new Map(allGenreRows.map((g) => [g.key, g.id]));
  const allEventTypeRows = await db.select({ id: eventTypes.id, key: eventTypes.key }).from(eventTypes);
  const eventTypeByKey = new Map(allEventTypeRows.map((e) => [e.key, e.id]));

  for (const item of data.artists) {
    await db.transaction(async (tx) => {
      let [existingUser] = await tx.select({ id: users.id }).from(users).where(eq(users.email, item.email));
      if (!existingUser) {
        const [insertedUser] = await tx.insert(users).values({
          email: item.email,
          name: item.displayName,
          role: "artist",
          locale: "ro",
          status: "active",
          emailVerified: false,
        }).returning({ id: users.id });
        existingUser = insertedUser;
      }

      const [existingArtist] = await tx.select({ id: artists.id }).from(artists).where(eq(artists.slug, item.slug));
      let artistId: string;
      if (existingArtist) {
        artistId = existingArtist.id;
        await tx.update(artists).set({
          displayName: item.displayName,
          baseCity: item.baseCity || null,
          whatsappPhone: item.whatsappPhone || null,
          isPublic: item.isPublic,
        }).where(eq(artists.id, artistId));
        artistsUpdated += 1;
      } else {
        const [insertedArtist] = await tx.insert(artists).values({
          userId: existingUser.id,
          slug: item.slug,
          displayName: item.displayName,
          baseCity: item.baseCity || null,
          whatsappPhone: item.whatsappPhone || null,
          isPublic: item.isPublic,
          createdBy: options.adminId,
        }).returning({ id: artists.id });
        artistId = insertedArtist.id;
        artistsCreated += 1;
      }

      await tx.insert(artistSettings).values({ artistId }).onConflictDoNothing();

      for (const [locale, bio, tagline] of [
        ["ro", item.bioRo ?? null, item.taglineRo ?? null],
        ["en", item.bioEn ?? null, item.taglineEn ?? null],
      ] as const) {
        if (bio !== null || tagline !== null) {
          await tx.insert(artistTranslations).values({ artistId, locale, bio, tagline }).onConflictDoUpdate({
            target: [artistTranslations.artistId, artistTranslations.locale],
            set: { bio, tagline },
          });
        }
      }

      const genreIds = item.genres.map((key) => genreByKey.get(key)).filter((id): id is string => Boolean(id));
      if (genreIds.length) {
        await tx.delete(artistGenres).where(eq(artistGenres.artistId, artistId));
        await tx.insert(artistGenres).values(genreIds.map((genreId) => ({ artistId, genreId }))).onConflictDoNothing();
      }

      if (item.links.length) {
        await tx.delete(artistLinks).where(eq(artistLinks.artistId, artistId));
        await tx.insert(artistLinks).values(
          item.links.map((link, sort) => ({ artistId, kind: link.kind, url: link.url, sort })),
        );
      }

      if (item.weeklyRules.length) {
        const existingRules = await tx.select({ id: availabilityRules.id })
          .from(availabilityRules).where(eq(availabilityRules.artistId, artistId));
        if (!existingRules.length) {
          await tx.insert(availabilityRules).values(item.weeklyRules.map((r) => ({
            artistId,
            weekday: r.weekday,
            isAvailable: r.isAvailable,
            windowStart: r.windowStart,
            windowEnd: r.windowEnd,
          })));
        }
      }
    });
  }

  const artistSlugs = [...new Set(resolvedBookings.map((b) => b.artistSlug))];
  const artistRows = artistSlugs.length
    ? await db.select({ id: artists.id, slug: artists.slug }).from(artists).where(inArray(artists.slug, artistSlugs))
    : [];
  const artistBySlug = new Map(artistRows.map((a) => [a.slug, a.id]));

  for (const item of resolvedBookings) {
    const artistId = artistBySlug.get(item.artistSlug);
    if (!artistId) {
      bookingsSkippedMissingArtist.push(item.reference);
      continue;
    }

    const [already] = await db.select({ id: bookings.id }).from(bookings)
      .where(and(eq(bookings.reference, item.reference), eq(bookings.artistId, artistId)));
    if (already) {
      bookingsSkippedExisting += 1;
      continue;
    }

    try {
      await db.transaction(async (tx) => {
        const [booking] = await tx.insert(bookings).values({
          reference: item.reference,
          artistId,
          eventTypeId: item.eventTypeKey ? (eventTypeByKey.get(item.eventTypeKey) ?? null) : null,
          clientName: item.clientName,
          clientEmail: item.clientEmail,
          clientPhone: item.clientPhone,
          clientLocale: item.clientLocale,
          eventDate: item.eventDate,
          locationCity: item.locationCity,
          locationVenue: item.locationVenue || null,
          status: item.status,
          source: "admin",
          inquirySentAt: new Date(),
          artistConfirmedAt: new Date(),
        }).returning({ id: bookings.id });

        const rangeSql = toRangeSql(item.range.start, item.range.end) as unknown as string;
        await tx.insert(bookingSlots).values({
          bookingId: booking.id,
          artistId,
          eventDate: item.eventDate,
          eventRange: rangeSql,
          blockedRange: rangeSql,
          status: item.status,
        });

        await tx.insert(auditLog).values({
          actorType: "admin",
          actorId: options.adminId,
          action: "migration.booking_imported",
          entityType: "booking",
          entityId: booking.id,
          after: { status: item.status, reference: item.reference },
          requestId,
        });
      });
      bookingsImported += 1;
    } catch (error) {
      if (isExclusionViolation(error)) {
        bookingOverlaps.push(item.reference);
        continue;
      }
      throw error;
    }
  }

  return {
    dryRun: false,
    artistsCreated,
    artistsUpdated,
    bookingsImported,
    bookingsSkippedExisting,
    bookingsSkippedMissingArtist,
    bookingOverlaps,
  };
}
