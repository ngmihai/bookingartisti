import { and, eq, exists, ilike, inArray, isNotNull, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import { fold, parseShortlistSlugs, searchSchema, type Filters } from "../search-schema";
import { artistCounty } from "./artist-regions";
import { normalizeCity } from "./booking/cities";
import { batchAvailability } from "./booking/load-availability";
import { listPublicArtists } from "./catalogue";
import type { Database } from "./db";
import {
  artistSearchDocuments as doc,
  artists,
  artistGenres,
  genres,
  genreTranslations,
  eventTypeTranslations,
  eventTypes,
  artistEventTypes,
} from "./db/schema";

type Reader = Pick<Database, "select">;
export async function listGenresAndEventTypes(db: Reader, locale: Locale) {
  const [styles, events] = await Promise.all([
    db
      .select({ key: genres.key, label: genreTranslations.label })
      .from(genres)
      .innerJoin(genreTranslations, eq(genreTranslations.genreId, genres.id))
      .where(eq(genreTranslations.locale, locale))
      .orderBy(genreTranslations.label),
    db
      .select({ key: eventTypes.key, label: eventTypeTranslations.label })
      .from(eventTypes)
      .innerJoin(eventTypeTranslations, eq(eventTypeTranslations.eventTypeId, eventTypes.id))
      .where(eq(eventTypeTranslations.locale, locale))
      .orderBy(eventTypeTranslations.label),
  ]);
  return { genres: styles, eventTypes: events };
}

export async function checkArtistAvailability(db: Reader, slug: string, date: string, city?: string) {
  const [artist] = await db
    .select({ id: artists.id })
    .from(artists)
    .where(and(eq(artists.slug, slug), eq(artists.isPublic, true)));
  if (!artist) return null;
  return (await batchAvailability(db, [artist.id], date, Date.now(), city)).get(artist.id) ?? null;
}

export async function searchArtists(
  db: Pick<Database, "transaction">,
  input: Partial<Filters>,
  options: { featured?: boolean; eventType?: string } = {},
) {
  const { q = "", city, country, county, date, genre, shortlist, locale, page, limit } = searchSchema.parse(input);
  const shortlistSlugs = parseShortlistSlugs(shortlist);
  const query = fold(q);
  const tokens = query.split(/\s+/).filter(Boolean);
  return db.transaction(
    async (tx) => {
      const candidates = await tx
        .select({
          id: artists.id,
          name: doc.normalizedName,
          base: doc.normalizedCity,
          rank: artists.featuredRank,
          event: options.eventType
            ? sql<boolean>`exists(select 1 from ${artistEventTypes} ae join ${eventTypes} et on et.id=ae.event_type_id where ae.artist_id=${artists.id} and et.key=${options.eventType})`
            : sql<boolean>`false`,
        })
        .from(doc)
        .innerJoin(artists, eq(artists.id, doc.artistId))
        .where(
          and(
            eq(doc.locale, locale),
            eq(artists.isPublic, true),
            options.featured ? isNotNull(artists.featuredRank) : undefined,
            shortlistSlugs.length ? inArray(artists.slug, shortlistSlugs) : undefined,
            genre?.startsWith("type-")
              ? sql`${artists.artistType}=${genre.slice(5)}`
              : genre
                ? exists(
                    tx
                      .select({ id: genres.id })
                      .from(artistGenres)
                      .innerJoin(genres, eq(genres.id, artistGenres.genreId))
                      .where(and(eq(artistGenres.artistId, artists.id), eq(genres.key, genre))),
                  )
                : undefined,
            ...tokens.map((token) => ilike(doc.normalizedName, `%${token.replace(/[\\%_]/g, "\\$&")}%`)),
          ),
        );
      const days = date
        ? await batchAvailability(
            tx,
            candidates.map((c) => c.id),
            date,
            Date.now(),
            city,
          )
        : undefined;
      const ranked = candidates
        .map((c) => {
          const availability = days?.get(c.id);
          const local = city
            ? normalizeCity(city) === normalizeCity(c.base)
            : !!county && (country ?? "RO") === "RO" && artistCounty(c.base) === county;
          const group = availability
            ? { available: 0, partial: 0, pending: 1, unavailable: 2 }[availability.status]
            : 0;
          const relevance = query ? (c.name === query ? 2 : c.name.startsWith(query) ? 1 : 0) : 0;
          return { ...c, availability, local, group, relevance };
        })
        .sort(
          (a, b) =>
            a.group - b.group ||
            Number(b.local) - Number(a.local) ||
            b.relevance - a.relevance ||
            Number(b.event) - Number(a.event) ||
            (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
            a.name.localeCompare(b.name, locale) ||
            a.id.localeCompare(b.id),
        );
      const visible = ranked.slice((page - 1) * limit, page * limit);
      const profiles = await listPublicArtists(
        tx,
        locale,
        undefined,
        visible.map((c) => c.id),
      );
      const items = visible.flatMap(({ id, local, event, availability }) => {
        const artist = profiles.find((p) => p.id === id);
        if (!artist) return [];
        const { displayName, artistType, slug, baseCity, photoId, altText, tagline, genres, preview } = artist;
        return [
          {
            displayName,
            artistType,
            slug,
            baseCity,
            photoId,
            altText,
            tagline,
            genres,
            preview,
            availability,
            travel:
              city || county || (country && country !== "RO")
                ? local
                  ? ("local" as const)
                  : ("travel" as const)
                : undefined,
            eventMatch: event,
          },
        ];
      });
      return {
        items,
        total: ranked.length,
        page,
        limit,
        hasOpen: ranked.some((c) => c.group === 0),
        hasLocal: ranked.some((c) => c.local && c.group === 0),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export type ArtistCardData = Awaited<ReturnType<typeof searchArtists>>["items"][number];
export function listFeaturedArtists(db: Database, locale: Locale) {
  return searchArtists(db, { locale, limit: 8 }, { featured: true });
}
