import { writeAudit } from "./audit";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Locale } from "next-intl";
import { linkKinds, type ProfileInput } from "../artist-schema";
import { artistScope, type Actor } from "./artists";
import type { Database } from "./db";
import {
  artistGenres, artistLinks, artistMedia, artists, artistSettings, artistTranslations, auditLog, genres,
  genreTranslations,
} from "./db/schema";
import { normalizePhoneForMatch } from "../phone";
import { preparePhoto, readPhoto, removePhoto, storePhoto } from "./photo";

type Reader = Pick<Database, "select">;
type Writer = Pick<Database, "select" | "insert" | "update" | "delete" | "transaction">;

export async function loadProfile(db: Reader, actor: Actor, id: string, locale: Locale) {
  const [artist] = await db.select({
    id: artists.id, displayName: artists.displayName, slug: artists.slug, baseCity: artists.baseCity,
    whatsappPhone: artists.whatsappPhone, isPublic: artists.isPublic, revision: artists.profileRevision,
    photoId: artistMedia.id, altText: artistMedia.altText, showGigCity: artistSettings.showGigCity,
    minGigMinutes: artistSettings.minGigMinutes,
    notifyEmail: artistSettings.notifyEmail, notifyWhatsapp: artistSettings.notifyWhatsapp,
    waitlistEnabled: artistSettings.waitlistEnabled, icsTokenHash: artistSettings.icsTokenHash,
  }).from(artists).leftJoin(artistMedia, and(
    eq(artists.profileImageId, artistMedia.id), eq(artists.id, artistMedia.artistId),
  )).leftJoin(artistSettings, eq(artistSettings.artistId, artists.id)).where(artistScope(actor, id));
  if (!artist) return null;

  const [translations, links, selected, labels] = await Promise.all([
    db.select({ locale: artistTranslations.locale, bio: artistTranslations.bio })
      .from(artistTranslations).where(eq(artistTranslations.artistId, id)),
    db.select({ kind: artistLinks.kind, url: artistLinks.url }).from(artistLinks).where(eq(artistLinks.artistId, id)),
    db.select({ id: artistGenres.genreId }).from(artistGenres).where(eq(artistGenres.artistId, id)),
    db.select().from(genreTranslations).orderBy(asc(genreTranslations.label)),
  ]);
  const catalogue = new Map<string, string>();
  for (const item of labels) {
    if (item.locale === locale || !catalogue.has(item.genreId)) catalogue.set(item.genreId, item.label);
  }
  const { icsTokenHash, ...artistRest } = artist;
  return {
    ...artistRest,
    showGigCity: artist.showGigCity ?? true,
    minGigMinutes: artist.minGigMinutes ?? null,
    notifyEmail: artist.notifyEmail ?? true,
    notifyWhatsapp: artist.notifyWhatsapp ?? true,
    waitlistEnabled: artist.waitlistEnabled ?? true,
    hasIcsToken: Boolean(icsTokenHash),
    bioRo: translations.find((row) => row.locale === "ro")?.bio ?? "",
    bioEn: translations.find((row) => row.locale === "en")?.bio ?? "",
    links,
    genres: Array.from(catalogue, ([id, label]) => ({ id, label, selected: selected.some((row) => row.id === id) })),
  };
}

export type ArtistProfile = NonNullable<Awaited<ReturnType<typeof loadProfile>>>;

export async function loadPhoto(db: Database, actor: Actor, photoId: string) {
  const [photo] = await db.select({ key: artistMedia.storageKey }).from(artistMedia)
    .innerJoin(artists, and(eq(artists.id, artistMedia.artistId), eq(artists.profileImageId, artistMedia.id)))
    .where(and(eq(artistMedia.id, photoId), actor.role === "admin" ? undefined : eq(artists.userId, actor.id)));
  return photo?.key ? readPhoto(photo.key) : null;
}

async function discardPhoto(key: string, artistId: string) {
  try {
    await removePhoto(key);
  } catch {
    console.error("Profile photo cleanup failed", { artistId });
  }
}

export async function saveProfile(
  db: Database, actor: Actor, id: string, revision: number, input: ProfileInput, file?: File,
) {
  const scope = artistScope(actor, id);
  const [artist] = await db.select({ photoId: artists.profileImageId, revision: artists.profileRevision })
    .from(artists).where(scope);
  if (!artist) return "forbidden";
  if (artist.revision !== revision) return "conflict";
  if ((file || artist.photoId) && !input.altText) return "missingAlt";
  if (input.genres.length) {
    const valid = await db.select({ id: genres.id }).from(genres).where(inArray(genres.id, input.genres));
    if (valid.length !== input.genres.length) return "invalid";
  }
  const photo = file ? await preparePhoto(file) : null;
  if (file && !photo) return "invalidPhoto";
  // Upload only after authorization, outside the lock. A failed transaction
  // must not delete the previous photo or keep a reference to the new one.
  const key = photo ? await storePhoto(photo) : null;
  let previousKey: string | null = null;
  try {
    const saved = await db.transaction(async (tx) => {
      // Claim this version before writing any associated rows. A concurrent
      // save may have committed while the image was being processed.
      const [current] = await tx.update(artists).set({
        displayName: input.displayName,
        baseCity: input.baseCity || null,
        whatsappPhone: input.whatsappPhone ? normalizePhoneForMatch(input.whatsappPhone) : null,
        profileRevision: revision + 1,
      }).where(and(scope, eq(artists.profileRevision, revision))).returning({ photoId: artists.profileImageId });
      if (!current) return false;
      if (key) {
        const [media] = await tx.insert(artistMedia).values({
          artistId: id, kind: "profile", storageKey: key, width: 512, height: 512, altText: input.altText,
        }).returning({ id: artistMedia.id });
        await tx.update(artists).set({ profileImageId: media.id }).where(scope);
      } else if (current.photoId) {
        await tx.update(artistMedia).set({ altText: input.altText })
          .where(and(eq(artistMedia.id, current.photoId), eq(artistMedia.artistId, id)));
      }
      if (key && current.photoId) {
        const [old] = await tx.delete(artistMedia)
          .where(and(eq(artistMedia.id, current.photoId), eq(artistMedia.artistId, id)))
          .returning({ key: artistMedia.storageKey });
        previousKey = old?.key ?? null;
      }
      for (const [locale, bio] of [["ro", input.bioRo], ["en", input.bioEn]] as const) {
        await tx.insert(artistTranslations).values({ artistId: id, locale, bio: bio || null })
          .onConflictDoUpdate({
            target: [artistTranslations.artistId, artistTranslations.locale], set: { bio: bio || null },
          });
      }
      await tx.delete(artistGenres).where(eq(artistGenres.artistId, id));
      if (input.genres.length) {
        await tx.insert(artistGenres).values(input.genres.map((genreId) => ({ artistId: id, genreId })));
      }
      await tx.delete(artistLinks).where(and(eq(artistLinks.artistId, id), inArray(artistLinks.kind, [...linkKinds])));
      const links = linkKinds.filter((kind) => input[kind]).map((kind, sort) => ({
        artistId: id, kind, url: input[kind], sort,
      }));
      if (links.length) await tx.insert(artistLinks).values(links);
      await tx.update(artistSettings).set({
        showGigCity: input.showGigCity,
        minGigMinutes: input.minGigMinutes,
        notifyEmail: input.notifyEmail,
        notifyWhatsapp: input.notifyWhatsapp,
        waitlistEnabled: input.waitlistEnabled,
      }).where(eq(artistSettings.artistId, id));
      await writeAudit(tx, actor, "artist.updated", "artist", id, { revision: revision + 1 });
      return true;
    });
    if (!saved) {
      if (key) await discardPhoto(key, id);
      return "conflict";
    }
  } catch (error) {
    if (key) await discardPhoto(key, id);
    throw error;
  }
  if (previousKey) await discardPhoto(previousKey, id);
  return "saved";
}

export async function setArtistVisibility(
  db: Writer, actor: Actor, id: string, revision: number, isPublic: boolean, requestId?: string,
) {
  if (actor.role !== "admin") return "forbidden";
  return db.transaction(async (tx) => {
    const [current] = await tx.select({
      isPublic: artists.isPublic, revision: artists.profileRevision,
    }).from(artists).where(eq(artists.id, id));
    if (!current) return "forbidden";
    if (current.revision !== revision) return "conflict";
    const [updated] = await tx.update(artists).set({
      isPublic, profileRevision: revision + 1,
    }).where(and(eq(artists.id, id), eq(artists.profileRevision, revision))).returning({ id: artists.id });
    if (!updated) return "conflict";
    await tx.insert(auditLog).values({
      actorType: "admin",
      actorId: actor.id,
      action: isPublic ? "artist.published" : "artist.unpublished",
      entityType: "artist",
      entityId: id,
      before: { isPublic: current.isPublic },
      after: { isPublic },
      requestId: requestId ?? crypto.randomUUID(),
    });
    return "saved";
  });
}
