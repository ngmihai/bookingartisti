import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import type { Actor } from "../artists";
import {
  artists,
  artistSettings,
  auditLog,
  bookings,
  bookingSlots,
  calendarSlotCancellations,
  eventTypeTranslations,
  holds,
  users,
  waitlistEntries,
} from "../db/schema";
import { generateToken, hashToken } from "./crypto";
import { type DbOrTx, preferredLabel, type RequestContext } from "./helpers";
import { artistIcsFeedUrl, dashboardBookingUrl } from "./urls";

export type IcsEventStatus = "CONFIRMED" | "TENTATIVE" | "CANCELLED";

export type IcsCalendarEvent = {
  slotId: string;
  bookingId: string;
  reference: string;
  eventType: string;
  city: string;
  startMs: number;
  endMs: number;
  status: IcsEventStatus;
  sequence: number;
  dashboardUrl: string;
};

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

// RFC 5545 §3.1: fold lines at <= 75 UTF-8 octets without splitting multi-byte code points.
export function foldIcsLine(line: string): string {
  const maxBytes = 75;
  if (Buffer.byteLength(line, "utf8") <= maxBytes) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = maxBytes;

  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      limit = maxBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n");
}

export function formatIcsUtc(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function localizedStatusLabel(status: IcsEventStatus, locale: Locale) {
  if (locale === "en") {
    return status === "CONFIRMED" ? "Confirmed" : status === "TENTATIVE" ? "Pending hold" : "Cancelled";
  }
  return status === "CONFIRMED" ? "Confirmat" : status === "TENTATIVE" ? "În așteptare" : "Anulat";
}

// Pure RFC 5545 serializer — strictly omits all client PII (no names, emails, phones, venues, notes, or IDs).
export function renderArtistIcsCalendar(input: {
  displayName: string;
  locale: Locale;
  generatedAtMs: number;
  events: readonly IcsCalendarEvent[];
}): string {
  const dtStamp = formatIcsUtc(input.generatedAtMs);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BookingArtisti.com//Calendar Feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`BookingArtisti — ${input.displayName}`)}`,
    "X-WR-TIMEZONE:Europe/Bucharest",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];

  for (const ev of input.events) {
    const statusText = localizedStatusLabel(ev.status, input.locale);
    const titleBits = [ev.reference, ev.eventType || null, ev.city || null].filter(Boolean);
    const summary = `[${statusText}] ${titleBits.join(" — ")}`;
    const description = input.locale === "en"
      ? `Reference: ${ev.reference}\nStatus: ${statusText}\nCity: ${ev.city}\nDetails: ${ev.dashboardUrl}`
      : `Referință: ${ev.reference}\nStatus: ${statusText}\nOraș: ${ev.city}\nDetalii: ${ev.dashboardUrl}`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:slot-${ev.slotId}@bookingartisti.com`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${formatIcsUtc(ev.startMs)}`,
      `DTEND:${formatIcsUtc(ev.endMs)}`,
      `SEQUENCE:${Math.max(0, ev.sequence)}`,
      `STATUS:${ev.status}`,
      `TRANSP:${ev.status === "CANCELLED" ? "TRANSPARENT" : "OPAQUE"}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      ...(ev.city ? [`LOCATION:${escapeIcsText(ev.city)}`] : []),
      `DESCRIPTION:${escapeIcsText(description)}`,
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

export type RotateIcsResult =
  | { ok: true; feedUrl: string; webcalUrl: string }
  | { ok: false; code: "forbidden" | "not_found" };

export async function rotateArtistIcsToken(
  db: DbOrTx,
  actor: Actor,
  artistId: string,
  ctx: RequestContext = {},
): Promise<RotateIcsResult> {
  const requestId = ctx.requestId ?? crypto.randomUUID();
  return db.transaction(async (tx): Promise<RotateIcsResult> => {
    const [artist] = await tx.select({
      id: artists.id,
      userId: artists.userId,
    }).from(artists).where(eq(artists.id, artistId));

    if (!artist) return { ok: false, code: "not_found" };
    if (actor.role !== "admin" && artist.userId !== actor.id) return { ok: false, code: "forbidden" };

    const fresh = generateToken();
    await tx.insert(artistSettings).values({
      artistId: artist.id,
      icsTokenHash: fresh.hash,
    }).onConflictDoUpdate({
      target: artistSettings.artistId,
      set: { icsTokenHash: fresh.hash },
    });

    await tx.insert(auditLog).values({
      actorType: actor.role,
      actorId: actor.id,
      action: "artist.ics_token_rotated",
      entityType: "artist",
      entityId: artist.id,
      requestId,
      ip: ctx.ip ?? null,
    });

    const feedUrl = artistIcsFeedUrl(fresh.raw);
    const webcalUrl = feedUrl.replace(/^https?:\/\//i, "webcal://");
    return { ok: true, feedUrl, webcalUrl };
  });
}

export async function revokeArtistIcsToken(
  db: DbOrTx,
  actor: Actor,
  artistId: string,
  ctx: RequestContext = {},
): Promise<{ ok: true } | { ok: false; code: "forbidden" | "not_found" }> {
  const requestId = ctx.requestId ?? crypto.randomUUID();
  return db.transaction(async (tx) => {
    const [artist] = await tx.select({
      id: artists.id,
      userId: artists.userId,
    }).from(artists).where(eq(artists.id, artistId));

    if (!artist) return { ok: false as const, code: "not_found" as const };
    if (actor.role !== "admin" && artist.userId !== actor.id) return { ok: false as const, code: "forbidden" as const };

    await tx.update(artistSettings).set({ icsTokenHash: null })
      .where(eq(artistSettings.artistId, artist.id));

    await tx.insert(auditLog).values({
      actorType: actor.role,
      actorId: actor.id,
      action: "artist.ics_token_revoked",
      entityType: "artist",
      entityId: artist.id,
      requestId,
      ip: ctx.ip ?? null,
    });

    return { ok: true as const };
  });
}

function mapBookingStatusToIcs(
  status: typeof bookings.$inferSelect.status,
  holdExpiresAt: Date | null | undefined,
  now: number,
): { icsStatus: IcsEventStatus; lazilyExpired: boolean } {
  if (status === "confirmed" || status === "completed") {
    return { icsStatus: "CONFIRMED", lazilyExpired: false };
  }
  if (status === "inquiry" || status === "held" || status === "contract_signed") {
    if (holdExpiresAt && holdExpiresAt.getTime() <= now) {
      return { icsStatus: "CANCELLED", lazilyExpired: true };
    }
    return { icsStatus: "TENTATIVE", lazilyExpired: false };
  }
  return { icsStatus: "CANCELLED", lazilyExpired: false };
}

export async function loadArtistIcsFeed(
  db: Pick<DbOrTx, "select">,
  rawToken: string,
  now = Date.now(),
): Promise<{ slug: string; displayName: string; body: string } | null> {
  if (!rawToken || rawToken.length < 16 || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);

  const [artist] = await db.select({
    id: artists.id,
    slug: artists.slug,
    displayName: artists.displayName,
    locale: users.locale,
  }).from(artistSettings)
    .innerJoin(artists, eq(artists.id, artistSettings.artistId))
    .innerJoin(users, eq(users.id, artists.userId))
    .where(eq(artistSettings.icsTokenHash, hash));

  if (!artist) return null;

  // Include all upcoming events and recent history (last 90 days) so cancellations propagate cleanly.
  const lookbackCutoff = new Date(now - 90 * 86_400_000).toISOString();

  const rows = await db.select({
    slotId: bookingSlots.id,
    bookingId: bookings.id,
    reference: bookings.reference,
    eventTypeId: bookings.eventTypeId,
    locationCity: bookings.locationCity,
    status: bookings.status,
    startMs: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    endMs: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    holdExpiresAt: holds.expiresAt,
    waitlistOfferStatus: waitlistEntries.status,
  }).from(bookingSlots)
    .innerJoin(bookings, eq(bookings.id, bookingSlots.bookingId))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .leftJoin(waitlistEntries, eq(waitlistEntries.offerBookingId, bookings.id))
    .where(and(
      eq(bookingSlots.artistId, artist.id),
      ne(bookings.status, "draft"),
      sql`upper(${bookingSlots.eventRange}) >= ${lookbackCutoff}::timestamptz`,
    ))
    .orderBy(asc(bookingSlots.eventDate), asc(bookingSlots.id));

  const visible = rows.filter((r) => !r.waitlistOfferStatus || r.waitlistOfferStatus === "claimed");
  const bookingIds = [...new Set(visible.map((r) => r.bookingId))];
  const eventTypeIds = [...new Set(visible.map((r) => r.eventTypeId).filter((v): v is string => Boolean(v)))];

  const [auditCounts, eventTypeLabels] = await Promise.all([
    bookingIds.length
      ? db.select({
        entityId: auditLog.entityId,
        count: sql<number>`count(*)::int`,
      }).from(auditLog).where(and(
        eq(auditLog.entityType, "booking"),
        inArray(auditLog.entityId, bookingIds),
      )).groupBy(auditLog.entityId)
      : Promise.resolve([]),
    eventTypeIds.length
      ? db.select({
        eventTypeId: eventTypeTranslations.eventTypeId,
        locale: eventTypeTranslations.locale,
        label: eventTypeTranslations.label,
      }).from(eventTypeTranslations).where(inArray(eventTypeTranslations.eventTypeId, eventTypeIds))
      : Promise.resolve([]),
  ]);

  const seqMap = new Map(auditCounts.map((row) => [row.entityId, Math.max(0, row.count - 1)]));

  const events: IcsCalendarEvent[] = visible.map((row) => {
    const { icsStatus, lazilyExpired } = mapBookingStatusToIcs(row.status, row.holdExpiresAt, now);
    const eventType = row.eventTypeId
      ? preferredLabel(eventTypeLabels.filter((e) => e.eventTypeId === row.eventTypeId), artist.locale)?.label ?? ""
      : "";
    const baseSeq = seqMap.get(row.bookingId) ?? 0;
    return {
      slotId: row.slotId,
      bookingId: row.bookingId,
      reference: row.reference,
      eventType,
      city: row.locationCity,
      startMs: row.startMs,
      endMs: row.endMs,
      status: icsStatus,
      sequence: lazilyExpired ? baseSeq + 1 : baseSeq,
      dashboardUrl: dashboardBookingUrl(artist.locale, row.bookingId),
    };
  });

  const removed = await db.select({
    slotId: calendarSlotCancellations.slotId, bookingId: calendarSlotCancellations.bookingId,
    sequence: calendarSlotCancellations.sequence, reference: bookings.reference,
    startMs: sql<number>`extract(epoch from lower(${calendarSlotCancellations.eventRange}))*1000`.mapWith(Number),
    endMs: sql<number>`extract(epoch from upper(${calendarSlotCancellations.eventRange}))*1000`.mapWith(Number),
  }).from(calendarSlotCancellations).innerJoin(bookings, eq(bookings.id, calendarSlotCancellations.bookingId))
    .where(and(eq(calendarSlotCancellations.artistId, artist.id),
      sql`upper(${calendarSlotCancellations.eventRange}) >= ${lookbackCutoff}::timestamptz`));
  for (const slot of removed) events.push({ ...slot, city: "", eventType: "", status: "CANCELLED",
    dashboardUrl: dashboardBookingUrl(artist.locale, slot.bookingId) });

  const body = renderArtistIcsCalendar({
    displayName: artist.displayName,
    locale: artist.locale,
    generatedAtMs: now,
    events,
  });

  return { slug: artist.slug, displayName: artist.displayName, body };
}
