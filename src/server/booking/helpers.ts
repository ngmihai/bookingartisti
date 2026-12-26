import { Temporal } from "@js-temporal/polyfill";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import type { SlotInput } from "../../booking-schema";
import type { Database } from "../db";
import {
  artists,
  artistSettings,
  auditLog,
  availabilityRules,
  bookings,
  bookingSlots,
  dateOverrideIntervals,
  dateOverrides,
  globalSettings,
  holds,
  users,
  waitlistEntries,
} from "../db/schema";
import { normalizeCity } from "./cities";
import { resolveSchedule, type Schedule } from "./availability";
import { localDateAt } from "./event-day";
import { queueNotification } from "./notifications";
import { bookingActionUrl, bookingShareUrl, dashboardBookingUrl } from "./urls";
import { formatBucharestDateTime, formatSlotSummary } from "./whatsapp";

export type DbOrTx = Pick<Database, "select" | "selectDistinct" | "insert" | "update" | "delete" | "transaction">;
export type Tx = Pick<Database, "select" | "selectDistinct" | "insert" | "update" | "delete">;

const defaultMaxActiveHoldsPerEmail = 2;

export type RequestContext = {
  requestId?: string;
  ip?: string | null;
  userAgent?: string | null;
  now?: number;
};

export function isExclusionViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    if ("code" in current && (current as { code?: unknown }).code === "23P01") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    if ("code" in current && (current as { code?: unknown }).code === "23505") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

export function maxActiveHoldsPerEmail() {
  const parsed = Number(process.env.MAX_ACTIVE_HOLDS_PER_EMAIL);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultMaxActiveHoldsPerEmail;
}

export function toRangeSql(startMs: number, endMs: number) {
  return sql`tstzrange(${new Date(startMs).toISOString()}::timestamptz, ${new Date(endMs).toISOString()}::timestamptz, '[)')`;
}

export function computeHoldExpiry(now: number, hours: number, earliestSlotStart: number) {
  return new Date(Math.min(now + hours * 3_600_000, earliestSlotStart));
}

export function preferredLabel<T extends { locale: string }>(rows: readonly T[], locale: Locale) {
  return rows.find((r) => r.locale === locale) ?? rows.find((r) => r.locale === "ro") ?? rows[0];
}

export type PreparedSlot = {
  eventDate: string;
  start: number;
  end: number;
  blockedStart: number;
  blockedEnd: number;
};

// Serialize destination-dependent travel checks. GiST still arbitrates range overlap.
export async function lockArtist(tx: Tx, artistId: string) {
  await tx.select({ id: artists.id }).from(artists).where(eq(artists.id, artistId)).for("update");
}

export async function prepareValidatedSlots(
  tx: Tx,
  artistId: string,
  slots: readonly SlotInput[],
  now: number,
  options: { city?: string; omitBookingId?: string; requireDestination?: boolean } = {},
): Promise<
  | {
    ok: true;
    prepared: PreparedSlot[];
    inquiryHours: number;
    holdHours: number;
    waitlistClaimHours: number;
    waitlistEnabled: boolean;
    notifyEmail: boolean;
    notifyWhatsapp: boolean;
  }
  | { ok: false; code: "invalid_slot" }
> {
  if (!slots.length) return { ok: false, code: "invalid_slot" };
  const sorted = [...slots].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) return { ok: false, code: "invalid_slot" };
  }

  const [config] = await tx.select({
    global: {
      dayCutoff: globalSettings.dayCutoff,
      inquiryHours: globalSettings.inquiryHours,
      holdHours: globalSettings.holdHours,
      waitlistClaimHours: globalSettings.waitlistClaimHours,
      minGigMinutes: globalSettings.minGigMinutes,
      bufferBeforeMin: globalSettings.bufferBeforeMin,
      bufferAfterMin: globalSettings.bufferAfterMin,
      travelBufferMin: globalSettings.travelBufferMin,
      slotStepMinutes: globalSettings.slotStepMinutes,
    },
    artist: {
      artistId: artistSettings.artistId,
      dayCutoff: artistSettings.dayCutoff,
      inquiryHours: artistSettings.inquiryHours,
      holdHours: artistSettings.holdHours,
      minGigMinutes: artistSettings.minGigMinutes,
      leadTimeDays: artistSettings.leadTimeDays,
      maxAdvanceDays: artistSettings.maxAdvanceDays,
      bufferBeforeMin: artistSettings.bufferBeforeMin,
      bufferAfterMin: artistSettings.bufferAfterMin,
      travelBufferMin: artistSettings.travelBufferMin,
      waitlistEnabled: artistSettings.waitlistEnabled,
      notifyEmail: artistSettings.notifyEmail,
      notifyWhatsapp: artistSettings.notifyWhatsapp,
    },
  }).from(artists)
    .crossJoin(globalSettings)
    .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
    .where(eq(artists.id, artistId));

  if (!config) return { ok: false, code: "invalid_slot" };

  const dateSet = new Set<string>([localDateAt(now).toString()]);
  for (const slot of sorted) {
    dateSet.add(slot.eventDate);
    dateSet.add(Temporal.PlainDate.from(slot.eventDate).add({ days: 1 }).toString());
  }
  const dates = [...dateSet];

  const [weekly, overrides] = await Promise.all([
    tx.select().from(availabilityRules).where(eq(availabilityRules.artistId, artistId)),
    tx.select({
      id: dateOverrides.id,
      eventDate: dateOverrides.eventDate,
      kind: dateOverrides.kind,
      dayCutoff: dateOverrides.dayCutoff,
      bufferBeforeMin: dateOverrides.bufferBeforeMin,
      bufferAfterMin: dateOverrides.bufferAfterMin,
      travelBufferMin: dateOverrides.travelBufferMin,
    }).from(dateOverrides).where(and(
      eq(dateOverrides.artistId, artistId),
      inArray(dateOverrides.eventDate, dates),
    )),
  ]);

  const customIds = overrides.filter((o) => o.kind === "custom_intervals").map((o) => o.id);
  const storedIntervals = customIds.length
    ? await tx.select({
      overrideId: dateOverrideIntervals.dateOverrideId,
      start: dateOverrideIntervals.startAt,
      end: dateOverrideIntervals.endAt,
    }).from(dateOverrideIntervals).where(inArray(dateOverrideIntervals.dateOverrideId, customIds))
    : [];

  const scheduleInput: Schedule = {
    global: config.global,
    artist: config.artist,
    weekly,
    overrides: overrides.map((row) => ({
      ...row,
      intervals: storedIntervals
        .filter((i) => i.overrideId === row.id)
        .map(({ start, end }) => ({ start: start.getTime(), end: end.getTime() })),
    })),
  };

  const prepared: PreparedSlot[] = [];
  for (const slot of sorted) {
    if (slot.start < now || slot.end <= slot.start) return { ok: false, code: "invalid_slot" };
    const schedule = resolveSchedule(slot.eventDate, now, scheduleInput);
    const minMs = schedule.minGigMinutes * 60_000;
    const stepMs = schedule.slotStepMinutes * 60_000;
    if (slot.end - slot.start < minMs) return { ok: false, code: "invalid_slot" };
    const containing = schedule.windows.find((w) => w.start <= slot.start && slot.end <= w.end);
    if (!containing) return { ok: false, code: "invalid_slot" };
    if ((slot.start - containing.start) % stepMs !== 0 || (slot.end - slot.start) % stepMs !== 0) {
      return { ok: false, code: "invalid_slot" };
    }
    if (schedule.travelMs && options.requireDestination && !options.city) return { ok: false, code: "invalid_slot" };
    if (schedule.travelMs && options.city) {
      const start = slot.start - schedule.beforeMs;
      const end = slot.end + schedule.afterMs;
      const nearby = await tx.select({ city: bookings.locationCity }).from(bookingSlots)
        .innerJoin(bookings, eq(bookingSlots.bookingId, bookings.id))
        .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
        .where(and(
          eq(bookingSlots.artistId, artistId),
          options.omitBookingId ? sql`${bookings.id} <> ${options.omitBookingId}` : undefined,
          or(eq(bookingSlots.status, "confirmed"), and(
            or(inArray(bookingSlots.status, ["held", "inquiry", "contract_signed"]),
              and(eq(bookingSlots.status, "draft"), eq(bookingSlots.isWaitlistOffer, true))),
            sql`${holds.expiresAt} > ${new Date(now).toISOString()}::timestamptz`)),
          sql`${bookingSlots.eventRange} && ${toRangeSql(schedule.day.start, schedule.day.end)}`,
          sql`${bookingSlots.blockedRange} && ${toRangeSql(start-schedule.travelMs, end+schedule.travelMs)}`,
          sql`NOT (${bookingSlots.blockedRange} && ${toRangeSql(start,end)})`,
        ));
      const city = normalizeCity(options.city);
      if (nearby.some((row) => normalizeCity(row.city) !== city)) return { ok: false, code: "invalid_slot" };
    }
    prepared.push({
      eventDate: slot.eventDate,
      start: slot.start,
      end: slot.end,
      blockedStart: slot.start - schedule.beforeMs,
      blockedEnd: slot.end + schedule.afterMs,
    });
  }

  for (let i = 1; i < prepared.length; i++) {
    if (prepared[i].blockedStart < prepared[i - 1].blockedEnd) {
      return { ok: false, code: "invalid_slot" };
    }
  }

  return {
    ok: true,
    prepared,
    inquiryHours: config.artist?.inquiryHours ?? config.global.inquiryHours,
    holdHours: config.artist?.holdHours ?? config.global.holdHours,
    waitlistClaimHours: config.global.waitlistClaimHours,
    waitlistEnabled: config.artist?.waitlistEnabled ?? true,
    notifyEmail: config.artist?.notifyEmail ?? true,
    notifyWhatsapp: config.artist?.notifyWhatsapp ?? true,
  };
}

export type ExpiredHoldRecord = {
  bookingId: string;
  artistId: string;
  previousStatus: typeof bookings.$inferSelect.status;
  holdKind: typeof holds.$inferSelect.kind;
  reference: string;
  artistName: string;
  clientEmail: string;
  clientLocale: Locale;
};

export async function expireStaleHolds(
  tx: Tx,
  filter: { artistId: string; ranges: readonly { start: number; end: number }[] } | { bookingId: string },
  now: number,
  requestId: string,
  ip?: string | null,
): Promise<ExpiredHoldRecord[]> {
  const nowDate = new Date(now);
  const expirableCondition = or(
    inArray(bookings.status, ["inquiry", "held", "contract_signed"]),
    and(eq(bookings.status, "draft"), eq(holds.kind, "waitlist_offer")),
  );

  let candidates: {
    bookingId: string;
    holdId: string;
    holdKind: typeof holds.$inferSelect.kind;
    artistId: string;
    status: typeof bookings.$inferSelect.status;
    reference: string;
    artistName: string;
    clientEmail: string;
    clientLocale: Locale;
  }[] = [];

  if ("bookingId" in filter) {
    candidates = await tx.select({
      bookingId: bookings.id,
      holdId: holds.id,
      holdKind: holds.kind,
      artistId: bookings.artistId,
      status: bookings.status,
      reference: bookings.reference,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        eq(bookings.id, filter.bookingId),
        expirableCondition,
        lte(holds.expiresAt, nowDate),
      ))
      .for("update", { of: bookings });
  } else {
    if (!filter.ranges.length) return [];
    const overlapPredicates = filter.ranges.map(
      (range) => sql`${bookingSlots.blockedRange} && ${toRangeSql(range.start, range.end)}`,
    );
    const matching = await tx.selectDistinct({
      bookingId: bookings.id,
    }).from(bookingSlots)
      .innerJoin(bookings, eq(bookings.id, bookingSlots.bookingId))
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        eq(bookingSlots.artistId, filter.artistId),
        expirableCondition,
        lte(holds.expiresAt, nowDate),
        or(...overlapPredicates),
      ));

    if (!matching.length) return [];
    const ids = matching.map((m) => m.bookingId).sort();
    candidates = await tx.select({
      bookingId: bookings.id,
      holdId: holds.id,
      holdKind: holds.kind,
      artistId: bookings.artistId,
      status: bookings.status,
      reference: bookings.reference,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        inArray(bookings.id, ids),
        expirableCondition,
        lte(holds.expiresAt, nowDate),
      ))
      .orderBy(asc(bookings.id))
      .for("update", { of: bookings });
  }

  const expired: ExpiredHoldRecord[] = [];
  for (const item of candidates) {
    await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
      .where(eq(holds.id, item.holdId));
    // Cascades booking_slots.status = 'expired' via slot_matches_booking FK, freeing exclusion constraint.
    await tx.update(bookings).set({ status: "expired" }).where(eq(bookings.id, item.bookingId));

    if (item.holdKind === "waitlist_offer") {
      const [lapsed] = await tx.update(waitlistEntries).set({
        status: "lapsed",
        claimTokenHash: null,
      }).where(and(
        eq(waitlistEntries.offerBookingId, item.bookingId),
        eq(waitlistEntries.status, "offered"),
      )).returning({ id: waitlistEntries.id });

      if (lapsed) {
        await tx.insert(auditLog).values({
          actorType: "system",
          action: "waitlist.offer_lapsed",
          entityType: "waitlist_entry",
          entityId: lapsed.id,
          before: { status: "offered" },
          after: { status: "lapsed" },
          requestId,
          ip: ip ?? null,
        });
      }
    } else {
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "booking.expired",
        entityType: "booking",
        entityId: item.bookingId,
        before: { status: item.status },
        after: { status: "expired" },
        requestId,
        ip: ip ?? null,
      });
    }

    expired.push({
      bookingId: item.bookingId,
      artistId: item.artistId,
      previousStatus: item.status,
      holdKind: item.holdKind,
      reference: item.reference,
      artistName: item.artistName,
      clientEmail: item.clientEmail,
      clientLocale: item.clientLocale,
    });
  }
  return expired;
}

export async function queueBookingExpiredEmail(
  tx: Tx,
  item: Pick<ExpiredHoldRecord, "bookingId" | "reference" | "artistName" | "clientEmail" | "clientLocale" | "previousStatus">,
) {
  const isInquiry = item.previousStatus === "inquiry";
  return queueNotification(tx, {
    kind: isInquiry ? "inquiry_expired_client" : "hold_expired_client",
    to: item.clientEmail,
    locale: item.clientLocale,
    dedupeKey: `expired:client:${item.bookingId}`,
    payload: item.clientLocale === "en" ? {
      subject: isInquiry
        ? `Inquiry expired — ${item.artistName} (${item.reference})`
        : `Booking hold expired — ${item.artistName} (${item.reference})`,
      heading: isInquiry
        ? `Your inquiry ${item.reference} has expired`
        : `The hold for booking ${item.reference} has expired`,
      paragraphs: [
        isInquiry
          ? `The temporary inquiry window for ${item.artistName} (${item.reference}) ended before confirmation, so the interval has been released.`
          : `The deposit hold window for ${item.artistName} (${item.reference}) ended before completion, so the reserved interval has been released.`,
        "If you are still interested, you can check the artist’s current availability and submit a new request.",
      ],
    } : {
      subject: isInquiry
        ? `Solicitare expirată — ${item.artistName} (${item.reference})`
        : `Reținere expirată — ${item.artistName} (${item.reference})`,
      heading: isInquiry
        ? `Solicitarea ${item.reference} a expirat`
        : `Termenul de reținere pentru ${item.reference} a expirat`,
      paragraphs: [
        isInquiry
          ? `Fereastra temporară pentru solicitarea către ${item.artistName} (${item.reference}) s-a încheiat fără confirmare, iar intervalul a fost eliberat.`
          : `Termenul limită pentru avansul rezervării ${item.reference} (${item.artistName}) a expirat, iar intervalul a fost eliberat.`,
        "Dacă mai ești interesat, poți verifica disponibilitatea actuală a artistului și trimite o nouă solicitare.",
      ],
    },
  });
}

export async function queueInquiryCreatedNotifications(
  tx: Tx,
  params: {
    bookingId: string;
    reference: string;
    artistName: string;
    artistEmail: string;
    artistLocale: Locale;
    notifyEmail: boolean;
    clientEmail: string;
    clientLocale: Locale;
    locationCity: string;
    eventTypeLabels: readonly { locale: string; label: string }[];
    slots: readonly { eventDate: string; start: number; end: number }[];
    expiresAt: Date;
    shareNonce: string;
    confirmNonce: string;
    declineNonce: string;
  },
): Promise<string[]> {
  const outboxIds: string[] = [];
  const shareUrl = bookingShareUrl(params.clientLocale, "MAIL_TOKEN");
  const confirmUrl = bookingActionUrl(params.artistLocale, "MAIL_TOKEN");
  const declineUrl = bookingActionUrl(params.artistLocale, "MAIL_TOKEN");
  const artistDashUrl = dashboardBookingUrl(params.artistLocale, params.bookingId);

  const clientEventLabel = preferredLabel(params.eventTypeLabels, params.clientLocale)?.label ?? "";
  const artistEventLabel = preferredLabel(params.eventTypeLabels, params.artistLocale)?.label ?? "";
  const artistSchedule = params.slots.map((s) => formatSlotSummary(s, params.artistLocale)).join("\n");
  const clientSchedule = params.slots.map((s) => formatSlotSummary(s, params.clientLocale)).join("\n");

  if (params.notifyEmail) {
    const artistOutbox = await queueNotification(tx, {
      kind: "inquiry_received_artist",
      to: params.artistEmail,
      locale: params.artistLocale,
      dedupeKey: `inquiry:artist:${params.bookingId}`,
      payload: params.artistLocale === "en" ? {
        subject: `New booking inquiry (${params.reference}) — ${params.locationCity}`,
        heading: `New inquiry for ${params.artistName} (${params.reference})`,
        paragraphs: [
          `A client requested the following interval(s) (held until ${formatBucharestDateTime(params.expiresAt, "en")}):`,
          `Event type: ${artistEventLabel}\nCity: ${params.locationCity}\nSchedule (Romania time):\n${artistSchedule}`,
          "Review the inquiry and press the button on the review page to confirm or decline.",
        ],
        links: [
          { label: "Review & confirm inquiry", url: confirmUrl, nonce: params.confirmNonce },
          { label: "Review & decline inquiry", url: declineUrl, nonce: params.declineNonce },
          { label: "Open in dashboard", url: artistDashUrl },
        ],
      } : {
        subject: `Solicitare nouă de rezervare (${params.reference}) — ${params.locationCity}`,
        heading: `Solicitare nouă pentru ${params.artistName} (${params.reference})`,
        paragraphs: [
          `Un client a solicitat următorul program (blocat temporar până la ${formatBucharestDateTime(params.expiresAt, "ro")}):`,
          `Tip eveniment: ${artistEventLabel}\nOraș: ${params.locationCity}\nProgram (ora României):\n${artistSchedule}`,
          "Deschide pagina de verificare și apasă butonul pentru a confirma sau refuza.",
        ],
        links: [
          { label: "Verifică și confirmă solicitarea", url: confirmUrl, nonce: params.confirmNonce },
          { label: "Verifică și refuză solicitarea", url: declineUrl, nonce: params.declineNonce },
          { label: "Deschide în panoul de control", url: artistDashUrl },
        ],
      },
    });
    if (artistOutbox) outboxIds.push(artistOutbox);
  }

  // Always notify active admins (PLAN.md §5).
  const admins = await tx.select({
    id: users.id,
    email: users.email,
    locale: users.locale,
  }).from(users).where(and(eq(users.role, "admin"), eq(users.status, "active")));
  for (const adminUser of admins) {
    if (adminUser.email === params.artistEmail && params.notifyEmail) continue;
    const adminDashUrl = dashboardBookingUrl(adminUser.locale, params.bookingId);
    const adminEventLabel = preferredLabel(params.eventTypeLabels, adminUser.locale)?.label ?? "";
    const adminSchedule = params.slots.map((s) => formatSlotSummary(s, adminUser.locale)).join("\n");
    const adminOutbox = await queueNotification(tx, {
      kind: "inquiry_received_admin",
      to: adminUser.email,
      locale: adminUser.locale,
      dedupeKey: `inquiry:admin:${params.bookingId}:${adminUser.id}`,
      payload: adminUser.locale === "en" ? {
        subject: `[Admin] New inquiry ${params.reference} — ${params.artistName}`,
        heading: `New inquiry ${params.reference} for ${params.artistName}`,
        paragraphs: [
          `Event: ${adminEventLabel} in ${params.locationCity}\nHeld until: ${formatBucharestDateTime(params.expiresAt, "en")}`,
          adminSchedule,
        ],
        links: [{ label: "Manage booking in dashboard", url: adminDashUrl }],
      } : {
        subject: `[Admin] Solicitare nouă ${params.reference} — ${params.artistName}`,
        heading: `Solicitare nouă ${params.reference} pentru ${params.artistName}`,
        paragraphs: [
          `Eveniment: ${adminEventLabel} în ${params.locationCity}\nBlocat până la: ${formatBucharestDateTime(params.expiresAt, "ro")}`,
          adminSchedule,
        ],
        links: [{ label: "Gestionează rezervarea în panou", url: adminDashUrl }],
      },
    });
    if (adminOutbox) outboxIds.push(adminOutbox);
  }

  const clientOutbox = await queueNotification(tx, {
    kind: "inquiry_received_client",
    to: params.clientEmail,
    locale: params.clientLocale,
    dedupeKey: `inquiry:client:${params.bookingId}`,
    payload: params.clientLocale === "en" ? {
      subject: `Inquiry received — ${params.artistName} (${params.reference})`,
      heading: `We received your inquiry for ${params.artistName}`,
      paragraphs: [
        `Reference: ${params.reference}\nEvent: ${clientEventLabel} in ${params.locationCity}`,
        `Requested schedule (Romania time):\n${clientSchedule}`,
        `Your slot is held until ${formatBucharestDateTime(params.expiresAt, "en")} while the artist reviews your request.`,
      ],
      links: [{ label: "Follow booking status", url: shareUrl, nonce: params.shareNonce }],
    } : {
      subject: `Solicitare înregistrată — ${params.artistName} (${params.reference})`,
      heading: `Solicitarea ta pentru ${params.artistName} a fost înregistrată`,
      paragraphs: [
        `Referință: ${params.reference}\nEveniment: ${clientEventLabel} în ${params.locationCity}`,
        `Program solicitat (ora României):\n${clientSchedule}`,
        `Intervalul este rezervat temporar până la ${formatBucharestDateTime(params.expiresAt, "ro")} cât timp artistul confirmă solicitarea.`,
      ],
      links: [{ label: "Urmărește statusul rezervării", url: shareUrl, nonce: params.shareNonce }],
    },
  });
  if (clientOutbox) outboxIds.push(clientOutbox);

  return outboxIds;
}
