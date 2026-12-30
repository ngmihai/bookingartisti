import { and, asc, eq, inArray, or,sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import { z } from "zod";
import { loadMonthAvailability, monthSchema } from "./booking/load-availability";
import { readPhoto } from "./photo";
import type { Database } from "./db";
import {
  globalSettings,artistSettings,artistGenres, artistLinks, artistMedia, artists, artistTranslations, genres, genreTranslations,
} from "./db/schema";

type Reader = Pick<Database, "select">;

function preferred<T extends { locale: string }>(rows: readonly T[], locale: Locale) {
  return rows.find((row) => row.locale === locale) ?? rows.find((row) => row.locale === "ro") ?? rows[0];
}

function pickText<T extends { locale: string }>(
  rows: readonly T[], locale: Locale, read: (row: T) => string | null,
) {
  const match = preferred(rows.filter((row) => Boolean(read(row))), locale) as T | undefined;
  return match ? (read(match) ?? "") : "";
}

function buildGenres(
  rows: readonly { key: string; locale: string; label: string }[], locale: Locale,
) {
  const keys = [...new Set(rows.map((row) => row.key))];
  return keys.map((key) => ({
    key,
    label: preferred(rows.filter((row) => row.key === key), locale).label,
  }));
}

export async function listPublicArtists(db: Reader, locale: Locale, genreKey?: string, onlyIds?: string[]) {
  const rows = await db.select({
    id: artists.id, artistType:artists.artistType, slug: artists.slug, displayName: artists.displayName, baseCity: artists.baseCity,
    photoId: artistMedia.id, altText: artistMedia.altText,
  }).from(artists).leftJoin(artistMedia, and(
    eq(artists.profileImageId, artistMedia.id), eq(artistMedia.artistId, artists.id), eq(artistMedia.isPublic,true),eq(artistMedia.kind,"profile"),
  )).where(and(eq(artists.isPublic, true), onlyIds ? inArray(artists.id, onlyIds) : undefined)).orderBy(asc(artists.displayName));
  if (!rows.length) return [];

  const ids = rows.map((row) => row.id);
  const [translations, tags] = await Promise.all([
    db.select({
      artistId: artistTranslations.artistId, locale: artistTranslations.locale,
      bio: artistTranslations.bio, tagline: artistTranslations.tagline,
    }).from(artistTranslations).where(inArray(artistTranslations.artistId, ids)),
    db.select({
      artistId: artistGenres.artistId, key: genres.key, locale: genreTranslations.locale, label: genreTranslations.label,
    }).from(artistGenres).innerJoin(genres, eq(genres.id, artistGenres.genreId))
      .innerJoin(genreTranslations, eq(genreTranslations.genreId, genres.id))
      .where(inArray(artistGenres.artistId, ids)).orderBy(asc(genreTranslations.label)),
  ]);

  return rows.flatMap((artist) => {
    const artistTags = buildGenres(tags.filter((tag) => tag.artistId === artist.id), locale);
    if (genreKey && !artistTags.some((tag) => tag.key === genreKey)) return [];
    const artistText = translations.filter((item) => item.artistId === artist.id);
    const bio = pickText(artistText, locale, (row) => row.bio);
    const tagline = pickText(artistText, locale, (row) => row.tagline);
    return [{ ...artist, bio, tagline, genres: artistTags }];
  });
}

export async function loadPublicProfile(db: Reader, slug: string, locale: Locale) {
  const [artist] = await db.select({
    id: artists.id, artistType:artists.artistType, slug: artists.slug, displayName: artists.displayName, baseCity: artists.baseCity,
    photoId: artistMedia.id, altText: artistMedia.altText,
  }).from(artists).leftJoin(artistMedia, and(
    eq(artists.profileImageId, artistMedia.id), eq(artistMedia.artistId, artists.id), eq(artistMedia.isPublic,true),eq(artistMedia.kind,"profile"),
  )).where(and(eq(artists.slug, slug), eq(artists.isPublic, true)));
  if (!artist) return null;

  const [translations, tags, links, gallery] = await Promise.all([
    db.select({
      locale: artistTranslations.locale, bio: artistTranslations.bio, tagline: artistTranslations.tagline,
      seoTitle: artistTranslations.seoTitle, seoDescription: artistTranslations.seoDescription,
    }).from(artistTranslations).where(eq(artistTranslations.artistId, artist.id)),
    db.select({
      key: genres.key, locale: genreTranslations.locale, label: genreTranslations.label,
    }).from(artistGenres).innerJoin(genres, eq(genres.id, artistGenres.genreId))
      .innerJoin(genreTranslations, eq(genreTranslations.genreId, genres.id))
      .where(eq(artistGenres.artistId, artist.id)).orderBy(asc(genreTranslations.label)),
    db.select({
      id: artistLinks.id, kind: artistLinks.kind, url: artistLinks.url,
    }).from(artistLinks).where(eq(artistLinks.artistId, artist.id)).orderBy(asc(artistLinks.sort)),
    db.select({id:artistMedia.id,alt:artistMedia.altText,width:artistMedia.width,height:artistMedia.height})
      .from(artistMedia).where(and(eq(artistMedia.artistId,artist.id),eq(artistMedia.kind,"gallery"),eq(artistMedia.isPublic,true)))
      .orderBy(asc(artistMedia.sort)).limit(6),
  ]);

  return {
    ...artist,gallery,
    bio: pickText(translations, locale, (row) => row.bio),
    tagline: pickText(translations, locale, (row) => row.tagline),
    seoTitle: pickText(translations, locale, (row) => row.seoTitle),
    seoDescription: pickText(translations, locale, (row) => row.seoDescription),
    genres: buildGenres(tags, locale),
    links: links.filter((link) => /^https?:\/\//i.test(link.url)),
  };
}

export async function loadPublicPhoto(db: Reader, photoId: string) {
  if (!z.uuid().safeParse(photoId).success) return null;
  const [photo] = await db.select({ key: artistMedia.storageKey }).from(artistMedia)
    .innerJoin(artists, and(
      eq(artists.id, artistMedia.artistId), eq(artists.isPublic,true),eq(artistMedia.isPublic,true),
      or(eq(artistMedia.kind,"gallery"),and(eq(artistMedia.kind,"profile"),eq(artists.profileImageId,artistMedia.id))),
    )).where(eq(artistMedia.id, photoId));
  return photo?.key ? readPhoto(photo.key) : null;
}

export async function loadPublicMonth(db: Reader, slug: string, month: string, now = Date.now(), city?:string) {
  if (!monthSchema.safeParse(month).success) return null;
  const [artist] = await db.select({ id: artists.id }).from(artists)
    .where(and(eq(artists.slug, slug), eq(artists.isPublic, true)));
  if (!artist) return null;
  return loadMonthAvailability(db, artist.id, month, { now, city });
}

export async function longestInquiryHours(db:Reader){
 const [row]=await db.select({hours:sql<number>`max(coalesce(${artistSettings.inquiryHours},${globalSettings.inquiryHours}))`})
   .from(artists).crossJoin(globalSettings).leftJoin(artistSettings,eq(artists.id,artistSettings.artistId)).where(eq(artists.isPublic,true));
 return row?.hours??null;
}
