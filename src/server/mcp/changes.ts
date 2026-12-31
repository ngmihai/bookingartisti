import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { confirmInquirySchema, extendHoldSchema, inquirySchema } from "../../booking-schema";
import { linkKinds, profileSchema } from "../../artist-schema";
import { destination } from "../../search-schema";
import { weeklySchema, overrideSchema } from "../../schedule-schema";
import { artists, artistSettings, bookings, holds, waitlistEntries } from "../db/schema";
import { loadProfile, saveProfile, setArtistVisibility } from "../profiles";
import { type DbOrTx, prepareValidatedSlots } from "../booking/helpers";
import { saveSchedule } from "../booking/schedules";
import {
  cancelBooking,
  createInquiry,
  declineInquiry,
  confirmInquiry,
  rotateShareToken,
  extendHold,
} from "../booking/service";
import { markAvansPaid } from "../booking/payments";
import { overrideWaitlistPromotion } from "../booking/waitlist";
import type { Actor } from "../artists";

const booking = z.strictObject({ bookingId: z.uuid() });
const schedule = { artistId: z.uuid() };
const masked = z
  .string()
  .trim()
  .min(4)
  .max(200)
  .regex(/^[\p{L} ,.'-]+$/u);
const key = z.uuid();
export const lookup = z.strictObject({ proposalId: z.uuid(), idempotency_key: key });
const changes = {
  propose_booking: inquirySchema
    .pick({ artistSlug: true, slots: true, eventTypeId: true, locale: true })
    .extend({ locationCity: destination })
    .strict(),
  confirm_inquiry: booking.extend(confirmInquirySchema.shape),
  decline_inquiry: booking,
  cancel_booking: booking,
  extend_hold: booking.extend({ extraHours: extendHoldSchema.shape.extraHours }),
  mark_avans_paid: booking,
  create_share_link: booking.extend({ locale: z.enum(["ro", "en"]) }),
  promote_waitlist_entry: z.strictObject({ entryId: z.uuid() }),
  set_date_override: z.strictObject({ ...schedule, change: overrideSchema }),
  update_weekly_availability: z.strictObject({ ...schedule, change: weeklySchema }),
  update_artist_profile: z.strictObject({
    ...schedule,
    revision: z.int32().nonnegative(),
    isPublic: z.boolean().optional(),
    patch: profileSchema
      .pick({
        displayName: true,
        artistType: true,
        taglineRo: true,
        taglineEn: true,
        bioRo: true,
        bioEn: true,
        genres: true,
        eventTypes: true,
        baseCity: true,
        instagram: true,
        tiktok: true,
        facebook: true,
        threads: true,
        x: true,
        youtube: true,
        spotify: true,
        apple_music: true,
        soundcloud: true,
        website: true,
      })
      .partial()
      .strict(),
  }),
};
export type Tool = keyof typeof changes;
export type Change = { [K in Tool]: { tool: K; data: z.output<(typeof changes)[K]> } }[Tool];
export const writeSchemas: Record<string, z.ZodType> = {
  ...Object.fromEntries(
    Object.entries(changes).map(([name, schema]) => [
      name,
      z.strictObject({ idempotency_key: key, reason: masked, change: schema }),
    ]),
  ),
  commit_booking: lookup,
};
export function parseChange(tool: string, raw: unknown): Change {
  if (!Object.hasOwn(changes, tool)) throw new Error();
  const data = changes[tool as Tool].parse(raw);
  if (tool === "update_artist_profile" && "patch" in data) {
    // Optional fields with defaults must never overwrite omitted profile fields.
    const source = (raw as { patch: Record<string, unknown> }).patch;
    data.patch = Object.fromEntries(Object.entries(data.patch).filter(([k]) => Object.hasOwn(source, k)));
    for (const [key, v] of Object.entries(data.patch)) {
      if (v && typeof v === "string" && (linkKinds as readonly string[]).includes(key)) {
        const url = new URL(v);
        if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search)
          throw new Error();
        continue;
      }
      if (typeof v === "string" && /@|(?:\d[ .-]*){7,}|https?:|\b(cnp|token|password)\b/i.test(v))
        throw new Error();
    }
  }
  return { tool, data } as Change;
}
export async function inspect(db: DbOrTx, c: Change) {
  if (c.tool === "propose_booking") {
    const d = c.data;
    const [a] = await db
      .select({
        id: artists.id,
        revision: artists.profileRevision,
        schedule: artistSettings.scheduleRevision,
      })
      .from(artists)
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .where(and(eq(artists.slug, d.artistSlug), eq(artists.isPublic, true)))
      .for("update", { of: artists });
    if (!a || !(await prepareValidatedSlots(db, a.id, d.slots, Date.now(), { city: d.locationCity })).ok)
      throw new Error();
    return a;
  }
  if (c.tool === "promote_waitlist_entry") {
    const [row] = await db
      .select({
        id: waitlistEntries.id,
        status: waitlistEntries.status,
        verified: sql<boolean>`email_verified_at is not null`,
        date: waitlistEntries.eventDate,
      })
      .from(waitlistEntries)
      .where(eq(waitlistEntries.id, c.data.entryId))
      .for("update");
    if (row?.status !== "waiting" || !row.verified) throw new Error();
    return row;
  }
  if ("artistId" in c.data) {
    const [row] = await db
      .select({
        id: artists.id,
        profile: artists.profileRevision,
        schedule: artistSettings.scheduleRevision,
        name: artists.displayName,
        public: artists.isPublic,
      })
      .from(artists)
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .where(eq(artists.id, c.data.artistId))
      .for("update", { of: artists });
    if (
      !row ||
      ("revision" in c.data
        ? row.profile !== c.data.revision
        : (row.schedule ?? 0) !== c.data.change.revision)
    )
      throw new Error();
    return row;
  }
  const [row] = await db
    .select({
      id: bookings.id,
      status: bookings.status,
      reference: bookings.reference,
      eventDate: bookings.eventDate,
      fee: bookings.feeMinor,
      deposit: bookings.avansAmountMinor,
      currency: bookings.currency,
      expiresAt: holds.expiresAt,
    })
    .from(bookings)
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .where(eq(bookings.id, c.data.bookingId))
    .for("update", { of: bookings });
  if (!row) throw new Error();
  if (c.tool === "mark_avans_paid") {
    if (
      row.status !== "contract_signed" ||
      !row.deposit ||
      row.deposit < 1 ||
      !["RON", "EUR"].includes(row.currency ?? "")
    )
      throw new Error();
  } else if (c.tool === "confirm_inquiry" || c.tool === "decline_inquiry") {
    if (row.status !== "inquiry") throw new Error();
  } else if (c.tool !== "create_share_link" && !["inquiry", "held", "contract_signed"].includes(row.status))
    throw new Error();
  if (c.tool !== "create_share_link" && (!row.expiresAt || row.expiresAt.getTime() <= Date.now()))
    throw new Error();
  return row;
}

export async function applyChange(db: DbOrTx, actor: Actor, c: Change, reason: string, contacts: unknown) {
  switch (c.tool) {
    case "propose_booking": {
      const fields = inquirySchema
        .pick({ clientName: true, clientEmail: true, clientPhone: true, locationVenue: true })
        .parse(contacts);
      return createInquiry(db, inquirySchema.parse({ ...fields, ...c.data }));
    }
    case "confirm_inquiry":
      return confirmInquiry(db, { bookingId: c.data.bookingId, actor }, confirmInquirySchema.parse(c.data));
    case "decline_inquiry":
      return declineInquiry(db, { bookingId: c.data.bookingId, actor }, reason);
    case "cancel_booking":
      return cancelBooking(db, c.data.bookingId, actor, reason);
    case "mark_avans_paid":
      return markAvansPaid(db, c.data.bookingId, { provider: "manual", actor });
    case "extend_hold":
      return extendHold(db, c.data.bookingId, actor, c.data.extraHours, reason);
    case "create_share_link":
      return rotateShareToken(db, c.data.bookingId, actor, c.data.locale);
    case "promote_waitlist_entry":
      return overrideWaitlistPromotion(db, c.data.entryId, actor, reason);
    case "set_date_override":
    case "update_weekly_availability":
      return { ok: await saveSchedule(db, actor, c.data.artistId, c.data.change) };
    case "update_artist_profile": {
      const { artistId, patch, isPublic, revision } = c.data;
      const current = await loadProfile(db, actor, artistId, "ro");
      if (!current || current.revision !== revision) throw new Error();
      let version = revision;
      if (Object.keys(patch).length) {
        const value = profileSchema.parse({
          ...current,
          baseCity: current.baseCity ?? "",
          artistType: current.artistType ?? "",
          altText: current.altText ?? "",
          whatsappPhone: current.whatsappPhone ?? "",
          featuredRank: current.featuredRank ?? undefined,
          showGigCity: current.showGigCity ? "1" : "0",
          notifyWhatsapp: current.notifyWhatsapp ? "1" : "0",
          notifyEmail: current.notifyEmail ? "1" : "0",
          waitlistEnabled: current.waitlistEnabled ? "1" : "0",
          genres: current.genres.filter((g) => g.selected).map((g) => g.id),
          ...Object.fromEntries(current.links.filter((l) => l.kind !== "other").map((l) => [l.kind, l.url])),
          customLinks: current.links
            .filter((l) => l.kind === "other" && l.label)
            .map((l) => ({ label: l.label!, url: l.url })),
          ...patch,
        });
        if ((await saveProfile(db, actor, artistId, version, value)) !== "saved") throw new Error();
        version++;
      }
      if (isPublic !== undefined && isPublic !== current.isPublic)
        return { ok: (await setArtistVisibility(db, actor, artistId, version, isPublic)) === "saved" };
      return { ok: version > revision };
    }
  }
}
