import { Temporal } from "@js-temporal/polyfill";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import {
  buildContractFormSchema,
  parseFieldSchema,
  type ConfirmInquiryInput,
  type InquiryInput,
  type SlotInput,
} from "../../booking-schema";
import type { Actor } from "../artists";
import type { Database } from "../db";
import {
  artists,
  artistSettings,
  auditLog,
  availabilityRules,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  contracts,
  contractTemplates,
  dateOverrideIntervals,
  dateOverrides,
  eventTypes,
  eventTypeTranslations,
  globalSettings,
  holds,
  users,
} from "../db/schema";
import { resolveSchedule, type Schedule } from "./availability";
import {
  encryptSensitive,
  generateBookingReference,
  generateToken,
  hashToken,
  signContractDownload,
} from "./crypto";
import { localDateAt } from "./event-day";
import { dispatchOutbox, queueNotification } from "./notifications";
import { formatMoney, manualPaymentProvider } from "./payments";
import { renderContractPdf } from "./pdf";
import { removeContractPdf, storeContractPdf } from "./storage";
import { verifyTurnstile } from "./turnstile";
import { bookingActionUrl, bookingShareUrl, contractSignUrl, dashboardBookingUrl } from "./urls";
import {
  buildInquiryWhatsAppMessage,
  buildWhatsAppUrl,
  formatBucharestDateTime,
  formatSlotSummary,
} from "./whatsapp";

type DbOrTx = Pick<Database, "select" | "selectDistinct" | "insert" | "update" | "delete" | "transaction">;
type Tx = Pick<Database, "select" | "selectDistinct" | "insert" | "update" | "delete">;

const defaultMaxActiveHoldsPerEmail = 2;
const contractRetentionYears = 5;

export type RequestContext = {
  requestId?: string;
  ip?: string | null;
  userAgent?: string | null;
  now?: number;
};

class RollbackResult<T> extends Error {
  constructor(readonly payload: T) {
    super("Rollback with domain result");
  }
}

export function isExclusionViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    if ("code" in current && (current as { code?: unknown }).code === "23P01") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

function maxActiveHoldsPerEmail() {
  const parsed = Number(process.env.MAX_ACTIVE_HOLDS_PER_EMAIL);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultMaxActiveHoldsPerEmail;
}

function toRangeSql(startMs: number, endMs: number) {
  return sql`tstzrange(${new Date(startMs).toISOString()}::timestamptz, ${new Date(endMs).toISOString()}::timestamptz, '[)')`;
}

function computeHoldExpiry(now: number, hours: number, earliestSlotStart: number) {
  return new Date(Math.min(now + hours * 3_600_000, earliestSlotStart));
}

function preferredLabel<T extends { locale: string }>(rows: readonly T[], locale: Locale) {
  return rows.find((r) => r.locale === locale) ?? rows.find((r) => r.locale === "ro") ?? rows[0];
}

type PreparedSlot = {
  eventDate: string;
  start: number;
  end: number;
  blockedStart: number;
  blockedEnd: number;
};

async function prepareValidatedSlots(
  tx: Tx,
  artistId: string,
  slots: readonly SlotInput[],
  now: number,
): Promise<
  | { ok: true; prepared: PreparedSlot[]; inquiryHours: number; holdHours: number }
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
      minGigMinutes: globalSettings.minGigMinutes,
      bufferBeforeMin: globalSettings.bufferBeforeMin,
      bufferAfterMin: globalSettings.bufferAfterMin,
      travelBufferMin: globalSettings.travelBufferMin,
      slotStepMinutes: globalSettings.slotStepMinutes,
    },
    artist: {
      dayCutoff: artistSettings.dayCutoff,
      inquiryHours: artistSettings.inquiryHours,
      holdHours: artistSettings.holdHours,
      minGigMinutes: artistSettings.minGigMinutes,
      leadTimeDays: artistSettings.leadTimeDays,
      maxAdvanceDays: artistSettings.maxAdvanceDays,
      bufferBeforeMin: artistSettings.bufferBeforeMin,
      bufferAfterMin: artistSettings.bufferAfterMin,
      travelBufferMin: artistSettings.travelBufferMin,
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
    prepared.push({
      eventDate: slot.eventDate,
      start: slot.start,
      end: slot.end,
      blockedStart: slot.start - schedule.beforeMs,
      blockedEnd: slot.end + schedule.afterMs,
    });
  }

  // Also ensure candidate blocked ranges do not overlap each other after adding buffers.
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
  };
}

export async function expireStaleHolds(
  tx: Tx,
  filter: { artistId: string; ranges: readonly { start: number; end: number }[] } | { bookingId: string },
  now: number,
  requestId: string,
  ip?: string | null,
): Promise<string[]> {
  const nowDate = new Date(now);
  let candidates: { bookingId: string; holdId: string; status: typeof bookings.$inferSelect.status }[] = [];

  if ("bookingId" in filter) {
    candidates = await tx.select({
      bookingId: bookings.id,
      holdId: holds.id,
      status: bookings.status,
    }).from(bookings)
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        eq(bookings.id, filter.bookingId),
        inArray(bookings.status, ["inquiry", "held", "contract_signed"]),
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
        inArray(bookingSlots.status, ["inquiry", "held", "contract_signed"]),
        lte(holds.expiresAt, nowDate),
        or(...overlapPredicates),
      ));

    if (!matching.length) return [];
    const ids = matching.map((m) => m.bookingId).sort();
    candidates = await tx.select({
      bookingId: bookings.id,
      holdId: holds.id,
      status: bookings.status,
    }).from(bookings)
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        inArray(bookings.id, ids),
        inArray(bookings.status, ["inquiry", "held", "contract_signed"]),
        lte(holds.expiresAt, nowDate),
      ))
      .orderBy(asc(bookings.id))
      .for("update", { of: bookings });
  }

  const expiredIds: string[] = [];
  for (const item of candidates) {
    await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
      .where(eq(holds.id, item.holdId));
    // Cascades booking_slots.status = 'expired' via slot_matches_booking FK.
    await tx.update(bookings).set({ status: "expired" }).where(eq(bookings.id, item.bookingId));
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
    expiredIds.push(item.bookingId);
  }
  return expiredIds;
}

export type CreateInquiryResult =
  | {
    ok: true;
    bookingId: string;
    reference: string;
    shareToken: string;
    shareUrl: string;
    whatsappUrl: string | null;
    expiresAt: string;
  }
  | {
    ok: false;
    code: "bot_check_failed" | "artist_not_found" | "invalid_event_type" | "invalid_slot" | "slot_taken" | "too_many_holds";
  };

export async function createInquiry(
  db: DbOrTx,
  input: InquiryInput,
  ctx: RequestContext = {},
): Promise<CreateInquiryResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();

  const humanOk = await verifyTurnstile(input.turnstileToken, ctx.ip);
  if (!humanOk) return { ok: false, code: "bot_check_failed" };

  const outboxIds: string[] = [];
  let result: CreateInquiryResult;

  try {
    result = await db.transaction(async (tx): Promise<CreateInquiryResult> => {
      const [artist] = await tx.select({
        id: artists.id,
        slug: artists.slug,
        displayName: artists.displayName,
        whatsappPhone: artists.whatsappPhone,
        artistEmail: users.email,
        artistLocale: users.locale,
      }).from(artists)
        .innerJoin(users, eq(users.id, artists.userId))
        .where(and(eq(artists.slug, input.artistSlug), eq(artists.isPublic, true)));
      if (!artist) return { ok: false, code: "artist_not_found" };

      const [eventType] = await tx.select({ id: eventTypes.id }).from(eventTypes)
        .where(eq(eventTypes.id, input.eventTypeId));
      if (!eventType) return { ok: false, code: "invalid_event_type" };

      const eventTypeLabels = await tx.select({
        locale: eventTypeTranslations.locale,
        label: eventTypeTranslations.label,
      }).from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, eventType.id));

      const validated = await prepareValidatedSlots(tx, artist.id, input.slots, now);
      if (!validated.ok) return { ok: false, code: "invalid_slot" };

      // Free stale holds overlapping the candidate blocked ranges in this same transaction.
      await expireStaleHolds(
        tx,
        {
          artistId: artist.id,
          ranges: validated.prepared.map((s) => ({ start: s.blockedStart, end: s.blockedEnd })),
        },
        now,
        requestId,
        ctx.ip,
      );

      // Cap active non-confirmed holds per contact email to deter hold-squatting.
      const [{ activeCount }] = await tx.select({
        activeCount: sql<number>`count(*)::int`,
      }).from(bookings)
        .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
        .where(and(
          eq(bookings.clientEmail, input.clientEmail),
          inArray(bookings.status, ["inquiry", "held", "contract_signed"]),
          gte(holds.expiresAt, nowDate),
        ));
      if (activeCount >= maxActiveHoldsPerEmail()) {
        return { ok: false, code: "too_many_holds" };
      }

      const earliestSlot = validated.prepared[0];
      const expiresAt = computeHoldExpiry(now, validated.inquiryHours, earliestSlot.start);
      const reference = generateBookingReference();

      const [booking] = await tx.insert(bookings).values({
        reference,
        artistId: artist.id,
        eventTypeId: eventType.id,
        clientName: input.clientName,
        clientEmail: input.clientEmail,
        clientPhone: input.clientPhone,
        clientLocale: input.locale,
        eventDate: earliestSlot.eventDate,
        locationCity: input.locationCity,
        locationVenue: input.locationVenue || null,
        status: "inquiry",
        source: "web",
        details: input.message ? { message: input.message } : {},
        inquirySentAt: nowDate,
      }).returning({ id: bookings.id });

      // The Postgres GiST exclusion constraint booking_slots_no_overlap is the referee.
      await tx.insert(bookingSlots).values(validated.prepared.map((slot) => ({
        bookingId: booking.id,
        artistId: artist.id,
        eventDate: slot.eventDate,
        eventRange: toRangeSql(slot.start, slot.end) as unknown as string,
        blockedRange: toRangeSql(slot.blockedStart, slot.blockedEnd) as unknown as string,
        status: "inquiry" as const,
      })));

      await tx.insert(holds).values({
        bookingId: booking.id,
        kind: "inquiry",
        expiresAt,
      });

      const share = generateToken();
      await tx.insert(bookingShareTokens).values({
        bookingId: booking.id,
        tokenHash: share.hash,
        scope: "read",
      });

      const confirmToken = generateToken();
      const declineToken = generateToken();
      await tx.insert(bookingActionTokens).values([
        {
          bookingId: booking.id,
          purpose: "artist_confirm",
          tokenHash: confirmToken.hash,
          expiresAt,
          createdFor: "artist",
        },
        {
          bookingId: booking.id,
          purpose: "artist_decline",
          tokenHash: declineToken.hash,
          expiresAt,
          createdFor: "artist",
        },
      ]);

      await tx.insert(auditLog).values({
        actorType: "client",
        action: "booking.inquiry_created",
        entityType: "booking",
        entityId: booking.id,
        after: {
          status: "inquiry",
          slotCount: validated.prepared.length,
          expiresAt: expiresAt.toISOString(),
        },
        requestId,
        ip: ctx.ip ?? null,
      });

      const shareUrl = bookingShareUrl(input.locale, share.raw);
      const confirmUrl = bookingActionUrl(artist.artistLocale, confirmToken.raw);
      const declineUrl = bookingActionUrl(artist.artistLocale, declineToken.raw);
      const artistDashUrl = dashboardBookingUrl(artist.artistLocale, booking.id);

      const clientEventLabel = preferredLabel(eventTypeLabels, input.locale)?.label ?? "";
      const artistEventLabel = preferredLabel(eventTypeLabels, artist.artistLocale)?.label ?? "";
      const artistSchedule = validated.prepared.map((s) => formatSlotSummary(s, artist.artistLocale)).join("\n");
      const clientSchedule = validated.prepared.map((s) => formatSlotSummary(s, input.locale)).join("\n");

      const whatsappMessage = buildInquiryWhatsAppMessage({
        locale: input.locale,
        reference,
        artistName: artist.displayName,
        slots: validated.prepared,
        eventType: clientEventLabel,
        city: input.locationCity,
        shareUrl,
      });
      const whatsappUrl = buildWhatsAppUrl(artist.whatsappPhone, whatsappMessage);

      const artistOutbox = await queueNotification(tx, {
        kind: "inquiry_received_artist",
        to: artist.artistEmail,
        locale: artist.artistLocale,
        dedupeKey: `inquiry:artist:${booking.id}`,
        payload: artist.artistLocale === "en" ? {
          subject: `New booking inquiry (${reference}) — ${input.locationCity}`,
          heading: `New inquiry for ${artist.displayName} (${reference})`,
          paragraphs: [
            `A client requested the following interval(s) (held until ${formatBucharestDateTime(expiresAt, "en")}):`,
            `Event type: ${artistEventLabel}\nCity: ${input.locationCity}\nSchedule (Romania time):\n${artistSchedule}`,
            "Review the inquiry and press the button on the review page to confirm or decline.",
          ],
          links: [
            { label: "Review & confirm inquiry", url: confirmUrl },
            { label: "Review & decline inquiry", url: declineUrl },
            { label: "Open in dashboard", url: artistDashUrl },
          ],
        } : {
          subject: `Solicitare nouă de rezervare (${reference}) — ${input.locationCity}`,
          heading: `Solicitare nouă pentru ${artist.displayName} (${reference})`,
          paragraphs: [
            `Un client a solicitat următorul program (blocat temporar până la ${formatBucharestDateTime(expiresAt, "ro")}):`,
            `Tip eveniment: ${artistEventLabel}\nOraș: ${input.locationCity}\nProgram (ora României):\n${artistSchedule}`,
            "Deschide pagina de verificare și apasă butonul pentru a confirma sau refuza.",
          ],
          links: [
            { label: "Verifică și confirmă solicitarea", url: confirmUrl },
            { label: "Verifică și refuză solicitarea", url: declineUrl },
            { label: "Deschide în panoul de control", url: artistDashUrl },
          ],
        },
      });
      if (artistOutbox) outboxIds.push(artistOutbox);

      // Notify active admins as well (PLAN.md §5).
      const admins = await tx.select({
        id: users.id,
        email: users.email,
        locale: users.locale,
      }).from(users).where(and(eq(users.role, "admin"), eq(users.status, "active")));
      for (const adminUser of admins) {
        if (adminUser.email === artist.artistEmail) continue;
        const adminDashUrl = dashboardBookingUrl(adminUser.locale, booking.id);
        const adminEventLabel = preferredLabel(eventTypeLabels, adminUser.locale)?.label ?? "";
        const adminSchedule = validated.prepared.map((s) => formatSlotSummary(s, adminUser.locale)).join("\n");
        const adminOutbox = await queueNotification(tx, {
          kind: "inquiry_received_admin",
          to: adminUser.email,
          locale: adminUser.locale,
          dedupeKey: `inquiry:admin:${booking.id}:${adminUser.id}`,
          payload: adminUser.locale === "en" ? {
            subject: `[Admin] New inquiry ${reference} — ${artist.displayName}`,
            heading: `New inquiry ${reference} for ${artist.displayName}`,
            paragraphs: [
              `Event: ${adminEventLabel} in ${input.locationCity}\nHeld until: ${formatBucharestDateTime(expiresAt, "en")}`,
              adminSchedule,
            ],
            links: [{ label: "Manage booking in dashboard", url: adminDashUrl }],
          } : {
            subject: `[Admin] Solicitare nouă ${reference} — ${artist.displayName}`,
            heading: `Solicitare nouă ${reference} pentru ${artist.displayName}`,
            paragraphs: [
              `Eveniment: ${adminEventLabel} în ${input.locationCity}\nBlocat până la: ${formatBucharestDateTime(expiresAt, "ro")}`,
              adminSchedule,
            ],
            links: [{ label: "Gestionează rezervarea în panou", url: adminDashUrl }],
          },
        });
        if (adminOutbox) outboxIds.push(adminOutbox);
      }

      const clientOutbox = await queueNotification(tx, {
        kind: "inquiry_received_client",
        to: input.clientEmail,
        locale: input.locale,
        dedupeKey: `inquiry:client:${booking.id}`,
        payload: input.locale === "en" ? {
          subject: `Inquiry received — ${artist.displayName} (${reference})`,
          heading: `We received your inquiry for ${artist.displayName}`,
          paragraphs: [
            `Reference: ${reference}\nEvent: ${clientEventLabel} in ${input.locationCity}`,
            `Requested schedule (Romania time):\n${clientSchedule}`,
            `Your slot is held until ${formatBucharestDateTime(expiresAt, "en")} while the artist reviews your request.`,
          ],
          links: [{ label: "Follow booking status", url: shareUrl }],
        } : {
          subject: `Solicitare înregistrată — ${artist.displayName} (${reference})`,
          heading: `Solicitarea ta pentru ${artist.displayName} a fost înregistrată`,
          paragraphs: [
            `Referință: ${reference}\nEveniment: ${clientEventLabel} în ${input.locationCity}`,
            `Program solicitat (ora României):\n${clientSchedule}`,
            `Intervalul este rezervat temporar până la ${formatBucharestDateTime(expiresAt, "ro")} cât timp artistul confirmă solicitarea.`,
          ],
          links: [{ label: "Urmărește statusul rezervării", url: shareUrl }],
        },
      });
      if (clientOutbox) outboxIds.push(clientOutbox);

      return {
        ok: true,
        bookingId: booking.id,
        reference,
        shareToken: share.raw,
        shareUrl,
        whatsappUrl,
        expiresAt: expiresAt.toISOString(),
      };
    });
  } catch (error) {
    if (isExclusionViolation(error)) {
      return { ok: false, code: "slot_taken" };
    }
    throw error;
  }

  if (result.ok && outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export async function recordWhatsAppClick(db: DbOrTx, rawShareToken: string, now = Date.now()) {
  if (!rawShareToken || rawShareToken.length > 128) return false;
  const hash = hashToken(rawShareToken);
  const [token] = await db.select({
    bookingId: bookingShareTokens.bookingId,
  }).from(bookingShareTokens).where(and(
    eq(bookingShareTokens.tokenHash, hash),
    eq(bookingShareTokens.scope, "read"),
    isNull(bookingShareTokens.revokedAt),
  ));
  if (!token) return false;
  const iso = new Date(now).toISOString();
  await db.update(bookings).set({
    details: sql`coalesce(${bookings.details}, '{}'::jsonb) || jsonb_build_object('whatsappClickedAt', ${iso}::text)`,
  }).where(eq(bookings.id, token.bookingId));
  return true;
}

export type ConfirmInquiryResult =
  | { ok: true; bookingId: string; contractToken: string; contractUrl: string; expiresAt: string }
  | { ok: false; code: "forbidden" | "not_found" | "expired" | "invalid_state" | "invalid_slot" | "slot_taken" };

export async function confirmInquiry(
  db: DbOrTx,
  target: { bookingId: string; actor: Actor } | { actionToken: string },
  input: ConfirmInquiryInput = {},
  ctx: RequestContext = {},
): Promise<ConfirmInquiryResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const outboxIds: string[] = [];

  try {
    const result = await db.transaction(async (tx): Promise<ConfirmInquiryResult> => {
      let bookingId: string;
      let actorType: "admin" | "artist";
      let actorId: string | null = null;
      let tokenRowId: string | null = null;

      if ("actionToken" in target) {
        const hash = hashToken(target.actionToken);
        const [tokenRow] = await tx.select().from(bookingActionTokens)
          .where(and(
            eq(bookingActionTokens.tokenHash, hash),
            eq(bookingActionTokens.purpose, "artist_confirm"),
            isNull(bookingActionTokens.usedAt),
          ))
          .for("update");
        if (!tokenRow) return { ok: false, code: "forbidden" };
        if (tokenRow.expiresAt.getTime() <= now) return { ok: false, code: "expired" };
        bookingId = tokenRow.bookingId;
        actorType = tokenRow.createdFor;
        tokenRowId = tokenRow.id;
      } else {
        bookingId = target.bookingId;
        actorType = target.actor.role;
        actorId = target.actor.id;
      }

      const [row] = await tx.select({
        id: bookings.id,
        reference: bookings.reference,
        artistId: bookings.artistId,
        artistUserId: artists.userId,
        artistName: artists.displayName,
        clientEmail: bookings.clientEmail,
        clientLocale: bookings.clientLocale,
        locationCity: bookings.locationCity,
        status: bookings.status,
        feeMinor: bookings.feeMinor,
        avansAmountMinor: bookings.avansAmountMinor,
        currency: bookings.currency,
      }).from(bookings)
        .innerJoin(artists, eq(artists.id, bookings.artistId))
        .where(eq(bookings.id, bookingId))
        .for("update", { of: bookings });

      if (!row) return { ok: false, code: "not_found" };
      if ("actor" in target && target.actor.role !== "admin" && row.artistUserId !== target.actor.id) {
        return { ok: false, code: "forbidden" };
      }

      const expired = await expireStaleHolds(tx, { bookingId }, now, requestId, ctx.ip);
      if (expired.length) return { ok: false, code: "expired" };
      if (row.status !== "inquiry") return { ok: false, code: "invalid_state" };

      const [settings] = await tx.select({
        holdHours: sql<number>`coalesce(${artistSettings.holdHours}, ${globalSettings.holdHours})`.mapWith(Number),
      }).from(artists)
        .crossJoin(globalSettings)
        .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
        .where(eq(artists.id, row.artistId));
      const holdHours = settings?.holdHours ?? 72;

      let finalSlots: { eventDate: string; start: number; end: number }[];
      let earliestEventDate: string | undefined;

      if (input.slots && input.slots.length > 0) {
        const validated = await prepareValidatedSlots(tx, row.artistId, input.slots, now);
        if (!validated.ok) throw new RollbackResult<ConfirmInquiryResult>({ ok: false, code: "invalid_slot" });

        await expireStaleHolds(
          tx,
          {
            artistId: row.artistId,
            ranges: validated.prepared.map((s) => ({ start: s.blockedStart, end: s.blockedEnd })),
          },
          now,
          requestId,
          ctx.ip,
        );

        await tx.delete(bookingSlots).where(eq(bookingSlots.bookingId, bookingId));
        await tx.insert(bookingSlots).values(validated.prepared.map((slot) => ({
          bookingId,
          artistId: row.artistId,
          eventDate: slot.eventDate,
          eventRange: toRangeSql(slot.start, slot.end) as unknown as string,
          blockedRange: toRangeSql(slot.blockedStart, slot.blockedEnd) as unknown as string,
          status: "inquiry" as const,
        })));
        finalSlots = validated.prepared.map((s) => ({ eventDate: s.eventDate, start: s.start, end: s.end }));
        earliestEventDate = validated.prepared[0].eventDate;
      } else {
        finalSlots = await tx.select({
          eventDate: bookingSlots.eventDate,
          start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
          end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
        }).from(bookingSlots).where(eq(bookingSlots.bookingId, bookingId)).orderBy(asc(bookingSlots.eventDate));
      }

      if (!finalSlots.length) throw new RollbackResult<ConfirmInquiryResult>({ ok: false, code: "invalid_slot" });
      const earliestStart = Math.min(...finalSlots.map((s) => s.start));
      if (earliestStart <= now) throw new RollbackResult<ConfirmInquiryResult>({ ok: false, code: "expired" });

      const expiresAt = computeHoldExpiry(now, holdHours, earliestStart);

      // Release inquiry hold and mark all unused action tokens used.
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "artist_confirmed" })
        .where(and(eq(holds.bookingId, bookingId), isNull(holds.releasedAt)));
      await tx.update(bookingActionTokens).set({ usedAt: nowDate })
        .where(and(eq(bookingActionTokens.bookingId, bookingId), isNull(bookingActionTokens.usedAt)));

      const nextFee = input.feeMinor !== undefined ? input.feeMinor : row.feeMinor;
      const nextAvans = input.avansAmountMinor !== undefined ? input.avansAmountMinor : row.avansAmountMinor;
      const nextCurrency = input.currency !== undefined ? input.currency : row.currency;

      // Cascades booking_slots.status = 'held' via slot_matches_booking FK.
      await tx.update(bookings).set({
        status: "held",
        artistConfirmedAt: nowDate,
        feeMinor: nextFee,
        avansAmountMinor: nextAvans,
        currency: nextCurrency,
        ...(earliestEventDate ? { eventDate: earliestEventDate } : {}),
      }).where(eq(bookings.id, bookingId));

      await tx.insert(holds).values({
        bookingId,
        kind: "client",
        expiresAt,
      });

      const contractTok = generateToken();
      await tx.insert(bookingShareTokens).values({
        bookingId,
        tokenHash: contractTok.hash,
        scope: "contract",
        expiresAt,
      });

      await tx.insert(auditLog).values({
        actorType,
        actorId: actorId ?? (tokenRowId ? row.artistUserId : null),
        action: "booking.confirmed_by_artist",
        entityType: "booking",
        entityId: bookingId,
        before: { status: "inquiry" },
        after: {
          status: "held",
          expiresAt: expiresAt.toISOString(),
          adjustedSlots: Boolean(input.slots?.length),
          viaToken: Boolean(tokenRowId),
        },
        requestId,
        ip: ctx.ip ?? null,
      });

      const contractUrl = contractSignUrl(row.clientLocale, contractTok.raw);

      const paymentReq = await manualPaymentProvider.requestAvans(
        { id: bookingId, reference: row.reference, artistId: row.artistId, locale: row.clientLocale },
        { amountMinor: nextAvans, currency: nextCurrency },
      );

      const schedule = finalSlots.map((s) => formatSlotSummary(s, row.clientLocale)).join("\n");
      const deadlineLabel = formatBucharestDateTime(expiresAt, row.clientLocale);

      const clientNotice = await queueNotification(tx, {
        kind: "inquiry_confirmed_client",
        to: row.clientEmail,
        locale: row.clientLocale,
        dedupeKey: `held:client:${bookingId}`,
        payload: row.clientLocale === "en" ? {
          subject: `${row.artistName} confirmed your booking (${row.reference})`,
          heading: `${row.artistName} confirmed your date — next steps`,
          paragraphs: [
            `Your inquiry ${row.reference} is now held until ${deadlineLabel} (Romania time).`,
            `City: ${row.locationCity}\nSchedule:\n${schedule}`,
            `To finalize your booking, please review and sign the contract using the private link below, then complete the deposit before the deadline.`,
            paymentReq.instructions,
          ],
          links: [{ label: "Complete and sign contract", url: contractUrl }],
        } : {
          subject: `${row.artistName} a confirmat rezervarea (${row.reference})`,
          heading: `${row.artistName} a confirmat data — pașii următori`,
          paragraphs: [
            `Solicitarea ${row.reference} este reținută pentru tine până la ${deadlineLabel} (ora României).`,
            `Oraș: ${row.locationCity}\nProgram:\n${schedule}`,
            `Pentru a finaliza rezervarea, te rugăm să completezi și să semnezi contractul folosind linkul privat de mai jos, apoi să achiți avansul înainte de termen.`,
            paymentReq.instructions,
          ],
          links: [{ label: "Completează și semnează contractul", url: contractUrl }],
        },
      });
      if (clientNotice) outboxIds.push(clientNotice);

      return {
        ok: true,
        bookingId,
        contractToken: contractTok.raw,
        contractUrl,
        expiresAt: expiresAt.toISOString(),
      };
    });

    if (result.ok && outboxIds.length) {
      await dispatchOutbox(db, outboxIds);
    }
    return result;
  } catch (error) {
    if (error instanceof RollbackResult) return error.payload as ConfirmInquiryResult;
    if (isExclusionViolation(error)) return { ok: false, code: "slot_taken" };
    throw error;
  }
}

export type DeclineInquiryResult =
  | { ok: true; bookingId: string }
  | { ok: false; code: "forbidden" | "not_found" | "expired" | "invalid_state" };

export async function declineInquiry(
  db: DbOrTx,
  target: { bookingId: string; actor: Actor } | { actionToken: string },
  reason = "",
  ctx: RequestContext = {},
): Promise<DeclineInquiryResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const cleanReason = reason.trim();
  const outboxIds: string[] = [];

  const result = await db.transaction(async (tx): Promise<DeclineInquiryResult> => {
    let bookingId: string;
    let actorType: "admin" | "artist";
    let actorId: string | null = null;
    let viaToken = false;

    if ("actionToken" in target) {
      const hash = hashToken(target.actionToken);
      const [tokenRow] = await tx.select().from(bookingActionTokens)
        .where(and(
          eq(bookingActionTokens.tokenHash, hash),
          eq(bookingActionTokens.purpose, "artist_decline"),
          isNull(bookingActionTokens.usedAt),
        ))
        .for("update");
      if (!tokenRow) return { ok: false, code: "forbidden" };
      if (tokenRow.expiresAt.getTime() <= now) return { ok: false, code: "expired" };
      bookingId = tokenRow.bookingId;
      actorType = tokenRow.createdFor;
      viaToken = true;
    } else {
      bookingId = target.bookingId;
      actorType = target.actor.role;
      actorId = target.actor.id;
    }

    const [row] = await tx.select({
      id: bookings.id,
      reference: bookings.reference,
      artistUserId: artists.userId,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
      status: bookings.status,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .where(eq(bookings.id, bookingId))
      .for("update", { of: bookings });

    if (!row) return { ok: false, code: "not_found" };
    if ("actor" in target && target.actor.role !== "admin" && row.artistUserId !== target.actor.id) {
      return { ok: false, code: "forbidden" };
    }

    const expired = await expireStaleHolds(tx, { bookingId }, now, requestId, ctx.ip);
    if (expired.length) return { ok: false, code: "expired" };
    if (row.status !== "inquiry") return { ok: false, code: "invalid_state" };

    await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "artist_declined" })
      .where(and(eq(holds.bookingId, bookingId), isNull(holds.releasedAt)));
    await tx.update(bookingActionTokens).set({ usedAt: nowDate })
      .where(and(eq(bookingActionTokens.bookingId, bookingId), isNull(bookingActionTokens.usedAt)));

    // Cascades booking_slots.status = 'declined', freeing the exclusion constraint range.
    await tx.update(bookings).set({
      status: "declined",
      artistDeclinedReason: cleanReason || null,
    }).where(eq(bookings.id, bookingId));

    await tx.insert(auditLog).values({
      actorType,
      actorId: actorId ?? (viaToken ? row.artistUserId : null),
      action: "booking.declined",
      entityType: "booking",
      entityId: bookingId,
      before: { status: "inquiry" },
      after: { status: "declined", hasReason: Boolean(cleanReason), viaToken },
      requestId,
      ip: ctx.ip ?? null,
    });

    const notice = await queueNotification(tx, {
      kind: "inquiry_declined_client",
      to: row.clientEmail,
      locale: row.clientLocale,
      dedupeKey: `declined:client:${bookingId}`,
      payload: row.clientLocale === "en" ? {
        subject: `Update on your inquiry (${row.reference})`,
        heading: `${row.artistName} could not accept inquiry ${row.reference}`,
        paragraphs: [
          `Unfortunately, your booking request ${row.reference} was declined and the temporary hold has been released.`,
          ...(cleanReason ? [`Note from artist: ${cleanReason}`] : []),
        ],
      } : {
        subject: `Actualizare solicitare (${row.reference})`,
        heading: `${row.artistName} nu a putut accepta solicitarea ${row.reference}`,
        paragraphs: [
          `Din păcate, solicitarea ta ${row.reference} a fost refuzată, iar intervalul a fost eliberat.`,
          ...(cleanReason ? [`Mesaj din partea artistului: ${cleanReason}`] : []),
        ],
      },
    });
    if (notice) outboxIds.push(notice);

    return { ok: true, bookingId };
  });

  if (result.ok && outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export type SignContractResult =
  | { ok: true; contractId: string; pdfSha256: string; downloadPath: string }
  | { ok: false; code: "not_found" | "expired" | "invalid_state" | "invalid_input" | "no_template" };

export async function signContract(
  db: DbOrTx,
  rawContractToken: string,
  payload: unknown,
  ctx: RequestContext = {},
): Promise<SignContractResult> {
  if (!rawContractToken || rawContractToken.length > 128) return { ok: false, code: "not_found" };
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const tokenHash = hashToken(rawContractToken);

  const [tok] = await db.select({
    bookingId: bookingShareTokens.bookingId,
    expiresAt: bookingShareTokens.expiresAt,
  }).from(bookingShareTokens).where(and(
    eq(bookingShareTokens.tokenHash, tokenHash),
    eq(bookingShareTokens.scope, "contract"),
    isNull(bookingShareTokens.revokedAt),
  ));
  if (!tok) return { ok: false, code: "not_found" };
  if (tok.expiresAt && tok.expiresAt.getTime() <= now) return { ok: false, code: "expired" };

  const [meta] = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistId: bookings.artistId,
    artistName: artists.displayName,
    artistEmail: users.email,
    artistLocale: users.locale,
    clientEmail: bookings.clientEmail,
    clientLocale: bookings.clientLocale,
    locationCity: bookings.locationCity,
    eventTypeId: bookings.eventTypeId,
    status: bookings.status,
    avansAmountMinor: bookings.avansAmountMinor,
    feeMinor: bookings.feeMinor,
    currency: bookings.currency,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .innerJoin(users, eq(users.id, artists.userId))
    .where(eq(bookings.id, tok.bookingId));

  if (!meta) return { ok: false, code: "not_found" };
  if (meta.status !== "held") {
    return { ok: false, code: meta.status === "expired" ? "expired" : "invalid_state" };
  }

  // Load latest published template for booking's locale (fallback to Romanian).
  const templates = await db.select().from(contractTemplates)
    .where(eq(contractTemplates.status, "published"))
    .orderBy(desc(contractTemplates.version));
  const template = templates.find((t) => t.locale === meta.clientLocale)
    ?? templates.find((t) => t.locale === "ro")
    ?? templates[0];
  if (!template) return { ok: false, code: "no_template" };

  const fieldSpecs = parseFieldSchema(template.fieldSchema);
  const formSchema = buildContractFormSchema(fieldSpecs);
  const parsed = formSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, code: "invalid_input" };

  const normalValues: Record<string, string> = {};
  const sensitiveValues: Record<string, string> = {};
  for (const spec of fieldSpecs) {
    if (!spec.enabled) continue;
    const value = parsed.data.fields[spec.key] ?? "";
    if (spec.sensitivity === "sensitive") {
      if (value) sensitiveValues[spec.key] = value;
    } else {
      normalValues[spec.key] = value;
    }
  }

  const [slots, eventTypeRows] = await Promise.all([
    db.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, meta.id)).orderBy(asc(bookingSlots.eventDate)),
    meta.eventTypeId
      ? db.select({ locale: eventTypeTranslations.locale, label: eventTypeTranslations.label })
        .from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, meta.eventTypeId))
      : Promise.resolve([]),
  ]);

  const eventTypeLabel = preferredLabel(eventTypeRows, meta.clientLocale)?.label ?? "—";
  const scheduleText = slots.map((s) => formatSlotSummary(s, meta.clientLocale)).join("\n");
  const avansFormatted = formatMoney({ amountMinor: meta.avansAmountMinor, currency: meta.currency }, meta.clientLocale);
  const feeFormatted = formatMoney({ amountMinor: meta.feeMinor, currency: meta.currency }, meta.clientLocale);
  const avansSummary = meta.clientLocale === "en"
    ? avansFormatted
      ? `Agreed deposit (avans): ${avansFormatted}${feeFormatted ? ` (total fee: ${feeFormatted})` : ""}.`
      : "Deposit amount as agreed between the parties."
    : avansFormatted
      ? `Avans stabilit: ${avansFormatted}${feeFormatted ? ` (onorariu total: ${feeFormatted})` : ""}.`
      : "Valoarea avansului este cea convenită între părți.";

  const variables: Record<string, string> = {
    reference: meta.reference,
    artist_name: meta.artistName,
    event_type: eventTypeLabel,
    event_schedule: scheduleText,
    location_city: meta.locationCity,
    avans_summary: avansSummary,
    ...normalValues,
    ...sensitiveValues,
  };

  // Render immutable light-mode PDF and store in private storage before locking the row.
  const { buffer, sha256 } = await renderContractPdf({
    locale: meta.clientLocale,
    reference: meta.reference,
    templateKey: template.key,
    templateVersion: template.version,
    body: template.body,
    variables,
    signedAt: nowDate,
  });
  const pdfKey = await storeContractPdf(buffer);
  const encryptedSensitive = Object.keys(sensitiveValues).length > 0 ? encryptSensitive(sensitiveValues) : null;
  const retentionUntil = new Date(nowDate);
  retentionUntil.setUTCFullYear(retentionUntil.getUTCFullYear() + contractRetentionYears);

  const outboxIds: string[] = [];
  let result: SignContractResult;
  try {
    result = await db.transaction(async (tx): Promise<SignContractResult> => {
      const [locked] = await tx.select({ status: bookings.status })
        .from(bookings).where(eq(bookings.id, meta.id)).for("update");
      if (!locked) return { ok: false, code: "not_found" };

      const expired = await expireStaleHolds(tx, { bookingId: meta.id }, now, requestId, ctx.ip);
      if (expired.length) return { ok: false, code: "expired" };
      if (locked.status !== "held") return { ok: false, code: "invalid_state" };

      const [contract] = await tx.insert(contracts).values({
        bookingId: meta.id,
        templateId: template.id,
        locale: meta.clientLocale,
        fieldValues: normalValues,
        sensitiveValues: encryptedSensitive,
        consents: {
          termsAccepted: true,
          accuracyConfirmed: true,
          privacyRead: true,
        },
        pdfKey,
        pdfSha256: sha256,
        signedAt: nowDate,
        signerIp: ctx.ip ?? null,
        signerUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
        retentionUntil,
      }).returning({ id: contracts.id });

      // Hold deadline does NOT move on contract signing (PLAN.md §5).
      await tx.update(bookings).set({
        status: "contract_signed",
        ...(normalValues.event_venue ? { locationVenue: normalValues.event_venue } : {}),
      }).where(eq(bookings.id, meta.id));

      await tx.insert(auditLog).values({
        actorType: "client",
        action: "booking.contract_signed",
        entityType: "booking",
        entityId: meta.id,
        before: { status: "held" },
        after: {
          status: "contract_signed",
          contractId: contract.id,
          templateId: template.id,
          pdfSha256: sha256,
          hasSensitiveFields: Boolean(encryptedSensitive),
        },
        requestId,
        ip: ctx.ip ?? null,
      });

      const pdfFilename = `contract-${meta.reference}.pdf`;
      const clientMail = await queueNotification(tx, {
        kind: "contract_signed_client",
        to: meta.clientEmail,
        locale: meta.clientLocale,
        dedupeKey: `contract:client:${contract.id}`,
        payload: meta.clientLocale === "en" ? {
          subject: `Signed contract attached — ${meta.reference}`,
          heading: `Your contract for ${meta.artistName} is signed`,
          paragraphs: [
            `Thank you! Your signed booking agreement (${meta.reference}) is attached to this email as a PDF.`,
            "Your booking will be confirmed once your deposit (avans) is recorded within the hold deadline.",
          ],
          pdfKey,
          pdfFilename,
        } : {
          subject: `Contract semnat atașat — ${meta.reference}`,
          heading: `Contractul pentru ${meta.artistName} a fost semnat`,
          paragraphs: [
            `Mulțumim! Găsești atașat contractul semnat (${meta.reference}) în format PDF.`,
            "Rezervarea devine confirmată odată cu înregistrarea avansului în termenul comunicat.",
          ],
          pdfKey,
          pdfFilename,
        },
      });
      if (clientMail) outboxIds.push(clientMail);

      const artistDashUrl = dashboardBookingUrl(meta.artistLocale, meta.id);

      const artistMail = await queueNotification(tx, {
        kind: "contract_signed_artist",
        to: meta.artistEmail,
        locale: meta.artistLocale,
        dedupeKey: `contract:artist:${contract.id}`,
        payload: meta.artistLocale === "en" ? {
          subject: `Contract signed (${meta.reference}) — awaiting deposit`,
          heading: `Client signed the contract for ${meta.reference}`,
          paragraphs: [
            "The signed contract PDF is attached. Once you receive the deposit (avans), mark it as paid in your dashboard to confirm the booking.",
          ],
          links: [{ label: "Open booking in dashboard", url: artistDashUrl }],
          pdfKey,
          pdfFilename,
        } : {
          subject: `Contract semnat (${meta.reference}) — așteaptă avansul`,
          heading: `Clientul a semnat contractul pentru ${meta.reference}`,
          paragraphs: [
            "Găsești atașat contractul semnat în format PDF. După încasarea avansului, marchează-l ca plătit din panoul de control pentru a confirma ferm rezervarea.",
          ],
          links: [{ label: "Deschide rezervarea în panou", url: artistDashUrl }],
          pdfKey,
          pdfFilename,
        },
      });
      if (artistMail) outboxIds.push(artistMail);

      const download = signContractDownload(contract.id, 300, now);
      return { ok: true, contractId: contract.id, pdfSha256: sha256, downloadPath: download.path };
    });
  } catch (error) {
    await removeContractPdf(pdfKey);
    throw error;
  }

  if (!result.ok) {
    await removeContractPdf(pdfKey);
    return result;
  }

  if (outboxIds.length) {
    const delivery = await dispatchOutbox(db, outboxIds);
    if (delivery.sent > 0) {
      await db.update(contracts).set({ emailedAt: nowDate }).where(eq(contracts.id, result.contractId));
    }
  }
  return result;
}

export type CancelBookingResult =
  | { ok: true; bookingId: string }
  | { ok: false; code: "forbidden" | "not_found" | "invalid_state" };

export async function cancelBooking(
  db: DbOrTx,
  bookingId: string,
  actor: Actor,
  reason = "",
  ctx: RequestContext = {},
): Promise<CancelBookingResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const cleanReason = reason.trim();
  const outboxIds: string[] = [];

  const result = await db.transaction(async (tx): Promise<CancelBookingResult> => {
    const [row] = await tx.select({
      id: bookings.id,
      reference: bookings.reference,
      artistUserId: artists.userId,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
      status: bookings.status,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .where(eq(bookings.id, bookingId))
      .for("update", { of: bookings });

    if (!row) return { ok: false, code: "not_found" };
    if (actor.role !== "admin" && row.artistUserId !== actor.id) return { ok: false, code: "forbidden" };
    if (!["inquiry", "held", "contract_signed", "confirmed"].includes(row.status)) {
      return { ok: false, code: "invalid_state" };
    }

    await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "cancelled" })
      .where(and(eq(holds.bookingId, bookingId), isNull(holds.releasedAt)));
    await tx.update(bookingActionTokens).set({ usedAt: nowDate })
      .where(and(eq(bookingActionTokens.bookingId, bookingId), isNull(bookingActionTokens.usedAt)));
    await tx.update(bookingShareTokens).set({ revokedAt: nowDate })
      .where(and(eq(bookingShareTokens.bookingId, bookingId), eq(bookingShareTokens.scope, "contract"), isNull(bookingShareTokens.revokedAt)));

    // Cascades booking_slots.status = 'cancelled', freeing the exclusion constraint range.
    await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, bookingId));

    await tx.insert(auditLog).values({
      actorType: actor.role,
      actorId: actor.id,
      action: "booking.cancelled",
      entityType: "booking",
      entityId: bookingId,
      before: { status: row.status },
      after: { status: "cancelled", hasReason: Boolean(cleanReason) },
      requestId,
      ip: ctx.ip ?? null,
    });

    const notice = await queueNotification(tx, {
      kind: "booking_cancelled_client",
      to: row.clientEmail,
      locale: row.clientLocale,
      dedupeKey: `cancelled:client:${bookingId}:${now}`,
      payload: row.clientLocale === "en" ? {
        subject: `Booking cancelled — ${row.reference}`,
        heading: `Booking ${row.reference} with ${row.artistName} has been cancelled`,
        paragraphs: [
          `Booking ${row.reference} has been cancelled and the reserved interval has been released.`,
          ...(cleanReason ? [`Reason: ${cleanReason}`] : []),
        ],
      } : {
        subject: `Rezervare anulată — ${row.reference}`,
        heading: `Rezervarea ${row.reference} pentru ${row.artistName} a fost anulată`,
        paragraphs: [
          `Rezervarea ${row.reference} a fost anulată, iar intervalul a fost eliberat.`,
          ...(cleanReason ? [`Motiv: ${cleanReason}`] : []),
        ],
      },
    });
    if (notice) outboxIds.push(notice);

    return { ok: true, bookingId };
  });

  if (result.ok && outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export type ExtendHoldResult =
  | { ok: true; expiresAt: string }
  | { ok: false; code: "forbidden" | "not_found" | "invalid_state" };

export async function extendHold(
  db: DbOrTx,
  bookingId: string,
  actor: Actor,
  extraHours: number,
  reason: string,
  ctx: RequestContext = {},
): Promise<ExtendHoldResult> {
  if (actor.role !== "admin") return { ok: false, code: "forbidden" };
  const now = ctx.now ?? Date.now();
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const cleanReason = reason.trim();

  return db.transaction(async (tx): Promise<ExtendHoldResult> => {
    const [row] = await tx.select({
      id: bookings.id,
      status: bookings.status,
      holdId: holds.id,
      expiresAt: holds.expiresAt,
    }).from(bookings)
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(eq(bookings.id, bookingId))
      .for("update", { of: bookings });

    if (!row) return { ok: false, code: "not_found" };
    if (!["inquiry", "held", "contract_signed"].includes(row.status)) {
      return { ok: false, code: "invalid_state" };
    }

    const [earliest] = await tx.select({
      start: sql<number>`min(floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000))`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, bookingId));

    const baseMs = Math.max(row.expiresAt.getTime(), now);
    const desiredMs = baseMs + extraHours * 3_600_000;
    const nextExpiry = new Date(earliest?.start ? Math.min(desiredMs, earliest.start) : desiredMs);

    await tx.update(holds).set({ expiresAt: nextExpiry }).where(eq(holds.id, row.holdId));
    await tx.update(bookingShareTokens).set({ expiresAt: nextExpiry })
      .where(and(eq(bookingShareTokens.bookingId, bookingId), eq(bookingShareTokens.scope, "contract"), isNull(bookingShareTokens.revokedAt)));

    await tx.insert(auditLog).values({
      actorType: "admin",
      actorId: actor.id,
      action: "booking.hold_extended",
      entityType: "booking",
      entityId: bookingId,
      before: { expiresAt: row.expiresAt.toISOString() },
      after: { expiresAt: nextExpiry.toISOString(), extraHours, reason: cleanReason },
      requestId,
      ip: ctx.ip ?? null,
    });

    return { ok: true, expiresAt: nextExpiry.toISOString() };
  });
}

export type RotateShareTokenResult =
  | { ok: true; shareToken: string; shareUrl: string }
  | { ok: false; code: "forbidden" | "not_found" };

export async function rotateShareToken(
  db: DbOrTx,
  bookingId: string,
  actor: Actor,
  locale: Locale,
  ctx: RequestContext = {},
): Promise<RotateShareTokenResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();

  return db.transaction(async (tx): Promise<RotateShareTokenResult> => {
    const [row] = await tx.select({
      id: bookings.id,
      artistUserId: artists.userId,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .where(eq(bookings.id, bookingId));

    if (!row) return { ok: false, code: "not_found" };
    if (actor.role !== "admin" && row.artistUserId !== actor.id) return { ok: false, code: "forbidden" };

    await tx.update(bookingShareTokens).set({ revokedAt: nowDate })
      .where(and(
        eq(bookingShareTokens.bookingId, bookingId),
        eq(bookingShareTokens.scope, "read"),
        isNull(bookingShareTokens.revokedAt),
      ));

    const fresh = generateToken();
    await tx.insert(bookingShareTokens).values({
      bookingId,
      tokenHash: fresh.hash,
      scope: "read",
    });

    await tx.insert(auditLog).values({
      actorType: actor.role,
      actorId: actor.id,
      action: "booking.share_token_rotated",
      entityType: "booking",
      entityId: bookingId,
      requestId,
      ip: ctx.ip ?? null,
    });

    const shareUrl = bookingShareUrl(locale, fresh.raw);
    return { ok: true, shareToken: fresh.raw, shareUrl };
  });
}
