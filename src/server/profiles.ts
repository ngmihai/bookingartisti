import { galleryChangeSchema, maxGalleryPhotos, maxGalleryVideos, type GalleryChange } from "../gallery-schema";
import { writeAudit } from "./audit";
import sharp from "sharp";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import { linkKinds, type ProfileInput } from "../artist-schema";
import { artistScope, type Actor } from "./artists";
import type { Database } from "./db";
import {
  artistEventTypes, artistGenres, artistLinks, artistMedia, artists, artistSettings, artistTranslations, auditLog, genres,
  genreTranslations, globalSettings,
} from "./db/schema";
import { normalizePhoneForMatch } from "../phone";
import { preparePhoto, readPhoto, removePhoto, storePhoto } from "./photo";
import { inspectPreview, readPreview, removePreview, storePreview } from "./preview";

type Reader = Pick<Database, "select">;
type Writer = Pick<Database, "select" | "insert" | "update" | "delete" | "transaction">;

export async function loadProfile(db: Reader, actor: Actor, id: string, locale: Locale) {
  const [artist] = await db.select({
    id: artists.id, displayName: artists.displayName, slug: artists.slug, baseCity: artists.baseCity,
    artistType:artists.artistType, featuredRank:artists.featuredRank,
    whatsappPhone: artists.whatsappPhone, isPublic: artists.isPublic, revision: artists.profileRevision,
    photoId: artistMedia.id, altText: artistMedia.altText, showGigCity: artistSettings.showGigCity,
    minGigMinutes: artistSettings.minGigMinutes,
    inquiryHours: artistSettings.inquiryHours, defaultInquiryHours: globalSettings.inquiryHours,
    notifyEmail: artistSettings.notifyEmail, notifyWhatsapp: artistSettings.notifyWhatsapp,
    waitlistEnabled: artistSettings.waitlistEnabled, icsTokenHash: artistSettings.icsTokenHash,
  }).from(artists).crossJoin(globalSettings).leftJoin(artistMedia, and(
    eq(artists.profileImageId, artistMedia.id), eq(artists.id, artistMedia.artistId),
  )).leftJoin(artistSettings, eq(artistSettings.artistId, artists.id)).where(artistScope(actor, id));
  if (!artist) return null;

  const [translations, links, selected, labels, events, gallery, previews] = await Promise.all([
    db.select({ locale: artistTranslations.locale, tagline:artistTranslations.tagline, bio: artistTranslations.bio })
      .from(artistTranslations).where(eq(artistTranslations.artistId, id)),
    db.select({ kind: artistLinks.kind, label: artistLinks.label, url: artistLinks.url })
      .from(artistLinks).where(eq(artistLinks.artistId, id)).orderBy(asc(artistLinks.sort)),
    db.select({ id: artistGenres.genreId }).from(artistGenres).where(eq(artistGenres.artistId, id)),
    db.select().from(genreTranslations).orderBy(asc(genreTranslations.label)),
    db.select().from(artistEventTypes).where(eq(artistEventTypes.artistId,id)),
    db.select({id:artistMedia.id,alt:artistMedia.altText,kind:artistMedia.kind,url:artistMedia.url}).from(artistMedia)
      .where(and(eq(artistMedia.artistId,id),inArray(artistMedia.kind,["gallery","video_link"]))).orderBy(asc(artistMedia.sort),asc(artistMedia.id)),
    db.select({ id: artistMedia.id, kind: artistMedia.kind, mimeType: artistMedia.mimeType }).from(artistMedia)
      .where(and(eq(artistMedia.artistId, id), inArray(artistMedia.kind, ["audio_preview", "video_preview"])))
      .orderBy(asc(artistMedia.sort)).limit(1),
  ]);
  const catalogue = new Map<string, string>();
  for (const item of labels) {
    if (item.locale === locale || !catalogue.has(item.genreId)) catalogue.set(item.genreId, item.label);
  }
  const { icsTokenHash, ...artistRest } = artist;
  const activePreview = previews[0]
    ? {
        id: previews[0].id,
        kind: previews[0].kind as "audio_preview" | "video_preview",
        mimeType: previews[0].mimeType,
      }
    : null;
  return {
    ...artistRest,
    showGigCity: artist.showGigCity ?? true,
    minGigMinutes: artist.minGigMinutes ?? null,
    notifyEmail: artist.notifyEmail ?? true,
    notifyWhatsapp: artist.notifyWhatsapp ?? true,
    waitlistEnabled: artist.waitlistEnabled ?? true,
    hasIcsToken: Boolean(icsTokenHash),
    preview: activePreview,
    gallery, eventTypes: events.map(row=>row.eventTypeId),
    taglineRo:translations.find(row=>row.locale==="ro")?.tagline ?? "",
    taglineEn:translations.find(row=>row.locale==="en")?.tagline ?? "",
    bioRo: translations.find((row) => row.locale === "ro")?.bio ?? "",
    bioEn: translations.find((row) => row.locale === "en")?.bio ?? "",
    links,
    genres: Array.from(catalogue, ([id, label]) => ({ id, label, selected: selected.some((row) => row.id === id) })),
  };
}

export type ArtistProfile = NonNullable<Awaited<ReturnType<typeof loadProfile>>>;

export async function loadPhoto(db: Database, actor: Actor, photoId: string) {
  const [photo] = await db.select({ key: artistMedia.storageKey }).from(artistMedia)
    .innerJoin(artists, and(eq(artists.id, artistMedia.artistId), or(eq(artistMedia.kind,"gallery"),eq(artists.profileImageId, artistMedia.id))))
    .where(and(eq(artistMedia.id, photoId), actor.role === "admin" ? undefined : eq(artists.userId, actor.id)));
  return photo?.key ? readPhoto(photo.key) : null;
}

export async function loadOwnedPreview(db: Database, actor: Actor, mediaId: string) {
  const [item] = await db.select({ key: artistMedia.storageKey, mimeType: artistMedia.mimeType })
    .from(artistMedia)
    .innerJoin(artists, eq(artists.id, artistMedia.artistId))
    .where(and(
      eq(artistMedia.id, mediaId),
      inArray(artistMedia.kind, ["audio_preview", "video_preview"]),
      actor.role === "admin" ? undefined : eq(artists.userId, actor.id),
    ));
  if (!item?.key || !item.mimeType) return null;
  const buffer = await readPreview(item.key);
  return buffer ? { buffer, mimeType: item.mimeType } : null;
}

async function discardPreview(key: string, artistId: string) {
  try {
    await removePreview(key);
  } catch {
    console.error("Preview media cleanup failed", { artistId });
  }
}

async function discardPhoto(key: string, artistId: string) {
  try {
    await removePhoto(key);
  } catch {
    console.error("Profile photo cleanup failed", { artistId });
  }
}

export async function saveProfile(
  db: Writer, actor: Actor, id: string, revision: number, input: ProfileInput, file?: File,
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
  const photo = file ? await preparePhoto(file,"profile") : null;
  if (file && !photo) return "invalidPhoto";
  // Upload only after authorization, outside the lock. A failed transaction
  // must not delete the previous photo or keep a reference to the new one.
  const dimensions = photo ? await sharp(photo).metadata() : null;
  const key = photo ? await storePhoto(photo) : null;
  let previousKey: string | null = null;
  try {
    const saved = await db.transaction(async (tx) => {
      // Claim this version before writing any associated rows. A concurrent
      // save may have committed while the image was being processed.
      const [current] = await tx.update(artists).set({
        displayName: input.displayName, artistType:input.artistType || null,
        ...(actor.role==="admin" && input.featuredRank!==undefined ? {featuredRank:input.featuredRank || null}:{}),
        baseCity: input.baseCity || null,
        whatsappPhone: input.whatsappPhone ? normalizePhoneForMatch(input.whatsappPhone) : null,
        profileRevision: revision + 1,
      }).where(and(scope, eq(artists.profileRevision, revision))).returning({ photoId: artists.profileImageId });
      if (!current) return false;
      if (key) {
        const [media] = await tx.insert(artistMedia).values({
          artistId: id, kind: "profile", storageKey: key, isPublic:true, width:dimensions?.width, height:dimensions?.height, altText: input.altText,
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
        const tagline=(locale==="ro"?input.taglineRo:input.taglineEn) || null;
        await tx.insert(artistTranslations).values({ artistId: id, locale, tagline, bio: bio || null })
          .onConflictDoUpdate({
            target: [artistTranslations.artistId, artistTranslations.locale], set: { tagline, bio: bio || null },
          });
      }
      await tx.delete(artistEventTypes).where(eq(artistEventTypes.artistId,id));
      if(input.eventTypes.length) await tx.insert(artistEventTypes).values(input.eventTypes.map(eventTypeId=>({artistId:id,eventTypeId})));
      await tx.delete(artistGenres).where(eq(artistGenres.artistId, id));
      if (input.genres.length) {
        await tx.insert(artistGenres).values(input.genres.map((genreId) => ({ artistId: id, genreId })));
      }
      await tx.delete(artistLinks).where(eq(artistLinks.artistId, id));
      const namedLinks = linkKinds.filter((kind) => input[kind]).map((kind) => ({
        artistId: id, kind, label: null as string | null, url: input[kind],
      }));
      const customLinks = input.customLinks.map((entry) => ({
        artistId: id, kind: "other" as const, label: entry.label, url: entry.url,
      }));
      const allLinks = [...namedLinks, ...customLinks].map((link, sort) => ({ ...link, sort }));
      if (allLinks.length) await tx.insert(artistLinks).values(allLinks);
      await tx.update(artistSettings).set({
        showGigCity: input.showGigCity,
        minGigMinutes: input.minGigMinutes,
        inquiryHours: input.inquiryHours,
        notifyEmail: input.notifyEmail,
        notifyWhatsapp: input.notifyWhatsapp,
        waitlistEnabled: input.waitlistEnabled,
      }).where(eq(artistSettings.artistId, id));
      await writeAudit(tx, actor, "artist.updated", "artist", id, {
        revision: revision + 1,
        ...(input.inquiryHours === undefined ? {} : input.inquiryHours === null
          ? { inheritsInquiryHours: true } : { inquiryHours: input.inquiryHours }),
      });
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

export async function changeGallery(db: Database, actor: Actor, id: string, revision: number, input: GalleryChange) {
  const parsed = galleryChangeSchema.safeParse(input);
  if (!parsed.success) return false;
  const change = parsed.data;
  const scope = artistScope(actor, id);
  const [artist] = await db.select({revision:artists.profileRevision}).from(artists).where(scope);
  if (artist?.revision !== revision) return false;
  const image = change.action === "add" ? await preparePhoto(change.file, "gallery") : null;
  if (change.action === "add" && !image) return false;
  const meta = image ? await sharp(image).metadata() : null;
  const key = image ? await storePhoto(image) : null;
  let oldKey: string | null = null;
  let saved = false;
  try {
    saved = await db.transaction(async tx => {
      const [current] = await tx.select({revision:artists.profileRevision}).from(artists).where(scope).for("update");
      if (current?.revision !== revision) return false;
      const media = await tx.select().from(artistMedia)
        .where(and(eq(artistMedia.artistId,id), inArray(artistMedia.kind,["gallery","video_link"])))
        .orderBy(asc(artistMedia.sort),asc(artistMedia.id));
      const sort = (media.at(-1)?.sort ?? -1) + 1;
      if (change.action === "add") {
        if (media.filter(item => item.kind === "gallery").length >= maxGalleryPhotos || !key || !meta) return false;
        await tx.insert(artistMedia).values({
          artistId:id, kind:"gallery", isPublic:true, storageKey:key,
          width:meta.width, height:meta.height, altText:change.alt, sort,
        });
      } else if (change.action === "video") {
        const videos = media.filter(item => item.kind === "video_link");
        if (videos.length >= maxGalleryVideos || videos.some(video => video.url === change.url)) return false;
        await tx.insert(artistMedia).values({
          artistId:id, kind:"video_link", isPublic:true, url:change.url, altText:change.alt || null, sort,
        });
      } else {
        const index = media.findIndex(item => item.id === change.mediaId);
        if (index < 0) return false;
        const item = media[index];
        if (change.action === "remove") {
          if (item.kind === "gallery") oldKey = item.storageKey;
          await tx.delete(artistMedia).where(eq(artistMedia.id,item.id));
        } else {
          const position = change.action === "first" ? 0 : index + (change.action === "up" ? -1 : 1);
          if (position < 0 || position >= media.length || position === index) return false;
          media.splice(index, 1);
          media.splice(position, 0, item);
          for (const [order, row] of media.entries()) {
            if (order !== row.sort) await tx.update(artistMedia).set({sort:order}).where(eq(artistMedia.id,row.id));
          }
        }
      }
      await tx.update(artists).set({profileRevision:sql`profile_revision+1`}).where(scope);
      await writeAudit(tx,actor,"gallery."+change.action,"artist",id,{revision:revision+1});
      return true;
    });
  } finally {
    if (!saved && key) await discardPhoto(key,id);
  }
  if (saved && oldKey) await discardPhoto(oldKey,id);
  return saved;
}

export type PreviewChange = { action: "set"; file: File } | { action: "remove" };
export async function changePreview(
  db: Database,
  actor: Actor,
  id: string,
  revision: number,
  change: PreviewChange,
) {
  const scope = artistScope(actor, id);
  const [artist] = await db.select({ revision: artists.profileRevision }).from(artists).where(scope);
  if (!artist || artist.revision !== revision) return { ok: false as const, code: "conflict" as const };

  const meta = change.action === "set" ? await inspectPreview(change.file) : null;
  if (change.action === "set" && !meta) return { ok: false as const, code: "invalidPreview" as const };

  const key = meta ? await storePreview(meta.buffer, meta.ext, meta.mime) : null;
  let oldKeys: string[] = [];
  let saved = false;
  let created: { id: string; kind: "audio_preview" | "video_preview"; mimeType: string } | null = null;
  try {
    saved = await db.transaction(async (tx) => {
      const [current] = await tx.select({ revision: artists.profileRevision }).from(artists).where(scope).for("update");
      if (current?.revision !== revision) return false;

      const removed = await tx.delete(artistMedia)
        .where(and(eq(artistMedia.artistId, id), inArray(artistMedia.kind, ["audio_preview", "video_preview"])))
        .returning({ key: artistMedia.storageKey });
      oldKeys = removed.map((row) => row.key).filter((value): value is string => Boolean(value));

      if (change.action === "set" && key && meta) {
        const [inserted] = await tx.insert(artistMedia).values({
          artistId: id,
          kind: meta.kind,
          storageKey: key,
          mimeType: meta.mime,
          isPublic: true,
          sort: 0,
        }).returning({ id: artistMedia.id });
        created = { id: inserted.id, kind: meta.kind, mimeType: meta.mime };
      }

      await tx.update(artists).set({ profileRevision: sql`profile_revision + 1` }).where(scope);
      await writeAudit(tx, actor, `preview.${change.action}`, "artist", id, { revision: revision + 1 });
      return true;
    });
  } finally {
    if (!saved && key) await discardPreview(key, id);
  }

  if (saved) {
    for (const oldKey of oldKeys) await discardPreview(oldKey, id);
    return {
      ok: true as const,
      preview: created as { id: string; kind: "audio_preview" | "video_preview"; mimeType: string } | null,
    };
  }
  return { ok: false as const, code: "conflict" as const };
}
