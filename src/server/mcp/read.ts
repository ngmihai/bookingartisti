import { and, eq, desc, asc, count, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { checkArtistAvailability, searchArtists, listGenresAndEventTypes } from "../artist-search";
import { searchSchema, searchDate } from "../../search-schema";
import { getDb } from "../db";
import {
  artists,
  artistSettings,
  artistTranslations,
  artistGenres,
  artistLinks,
  bookings,
  bookingSlots,
  waitlistEntries,
  genres,
  eventTypes,
  availabilityRules,
} from "../db/schema";
import { bounds } from "../booking/load-availability";

const listing = z.strictObject({
  artistId: z.uuid().optional(),
  date: z.iso.date().optional(),
  limit: z.int().min(1).max(50).default(20),
  offset: z.int().min(0).max(10000).default(0),
});
const slug = z.string().regex(/^[a-z0-9-]{1,80}$/);
export const reads = {
  search_artists: searchSchema.strict(),
  get_artist_profile: z.strictObject({ slug }),
  check_availability: z.strictObject({ slug, date: searchDate, city: searchSchema.shape.city }),
  list_bookings: listing,
  get_booking_details: z.strictObject({ bookingId: z.uuid() }),
  list_waitlist: listing,
  get_agency_summary: z.strictObject({}),
};
const bookingView = {
  id: bookings.id,
  reference: bookings.reference,
  artistId: bookings.artistId,
  date: bookings.eventDate,
  status: bookings.status,
  feeMinor: bookings.feeMinor,
  avansAmountMinor: bookings.avansAmountMinor,
  currency: bookings.currency,
};
export async function readTool(name: keyof typeof reads, raw: unknown) {
  const db = getDb();
  switch (name) {
    case "search_artists":
      return searchArtists(db, reads[name].parse(raw));
    case "check_availability": {
      const { slug, date, city } = reads[name].parse(raw);
      return checkArtistAvailability(db, slug, date, city);
    }
    case "get_artist_profile": {
      const { slug } = reads[name].parse(raw);
      const [artist] = await db
        .select({
          id: artists.id,
          name: artists.displayName,
          slug: artists.slug,
          artistType: artists.artistType,
          city: artists.baseCity,
          public: artists.isPublic,
          profileRevision: artists.profileRevision,
          scheduleRevision: artistSettings.scheduleRevision,
        })
        .from(artists)
        .leftJoin(artistSettings, eq(artists.id, artistSettings.artistId))
        .where(eq(artists.slug, slug));
      if (!artist) return null;
      const [texts, styles, links, weekly] = await Promise.all([
        db
          .select({
            locale: artistTranslations.locale,
            bio: artistTranslations.bio,
            tagline: artistTranslations.tagline,
          })
          .from(artistTranslations)
          .where(eq(artistTranslations.artistId, artist.id)),
        db
          .select({ id: artistGenres.genreId })
          .from(artistGenres)
          .where(eq(artistGenres.artistId, artist.id)),
        db
          .select({ kind: artistLinks.kind, url: artistLinks.url })
          .from(artistLinks)
          .where(eq(artistLinks.artistId, artist.id)),
        db
          .select({
            weekday: availabilityRules.weekday,
            start: availabilityRules.windowStart,
            end: availabilityRules.windowEnd,
          })
          .from(availabilityRules)
          .where(
            and(
              eq(availabilityRules.artistId, artist.id),
              eq(availabilityRules.isAvailable, true),
              sql`valid_from IS NULL AND valid_to IS NULL`,
            ),
          ),
      ]);
      // Do not forward arbitrary URL parameters or private links to a connector.
      const showcase = links.flatMap((link) => {
        try {
          const url = new URL(link.url);
          if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return [];
          if (!/(^|\.)(youtube\.com|youtu\.be|spotify\.com|instagram\.com|tiktok\.com|facebook\.com|threads\.net|threads\.com|x\.com|twitter\.com|music\.apple\.com|soundcloud\.com)$/i.test(url.hostname)) return [];
          return [link];
        } catch {
          return [];
        }
      });
      return {
        ...artist,
        scheduleRevision: artist.scheduleRevision ?? 0,
        texts,
        styles,
        links: showcase,
        weekly,
      };
    }
    case "list_bookings": {
      const { date, artistId, limit, offset } = listing.parse(raw);
      return db
        .select(bookingView)
        .from(bookings)
        .where(
          and(
            artistId ? eq(bookings.artistId, artistId) : undefined,
            date ? eq(bookings.eventDate, date) : undefined,
          ),
        )
        .orderBy(desc(bookings.eventDate), bookings.id)
        .limit(limit)
        .offset(offset);
    }
    case "get_booking_details": {
      const { bookingId } = reads[name].parse(raw);
      const [booking] = await db.select(bookingView).from(bookings).where(eq(bookings.id, bookingId));
      if (!booking) return null;
      const slots = await db
        .select({ eventDate: bookingSlots.eventDate, ...bounds(bookingSlots.eventRange) })
        .from(bookingSlots)
        .where(eq(bookingSlots.bookingId, bookingId))
        .orderBy(bookingSlots.eventRange);
      return { ...booking, slots };
    }
    case "list_waitlist": {
      const { date, artistId, limit, offset } = listing.parse(raw);
      const w = waitlistEntries;
      return db
        .select({
          id: w.id,
          artistId: w.artistId,
          date: w.eventDate,
          status: w.status,
          requested: w.requestedRange,
        })
        .from(w)
        .where(
          and(
            isNotNull(w.emailVerifiedAt),
            artistId ? eq(w.artistId, artistId) : undefined,
            date ? eq(w.eventDate, date) : undefined,
          ),
        )
        .orderBy(asc(w.createdAt), w.id)
        .limit(limit)
        .offset(offset);
    }
    case "get_agency_summary": {
      reads[name].parse(raw);
      return {
        bookings: await db
          .select({ status: bookings.status, count: count() })
          .from(bookings)
          .groupBy(bookings.status),
        genres: await db.select().from(genres),
        events: await db.select().from(eventTypes),
        labels: await listGenresAndEventTypes(db, "ro"),
        roster: await db
          .select({ id: artists.id, slug: artists.slug, public: artists.isPublic })
          .from(artists)
          .orderBy(artists.id)
          .limit(100),
      };
    }
  }
}
