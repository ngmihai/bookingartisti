import {approvalDelivery} from "../mcp/delegation";
import { localDemo } from "../config";
import { deliveryToken } from "./crypto";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import {
  buildContractFormSchema,
  parseFieldSchema,
  type ConfirmInquiryInput,
  type InquiryInput,
} from "../../booking-schema";
import type { Actor } from "../artists";
import {
  artists,
  artistSettings,
  auditLog,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  contracts,
  calendarSlotCancellations,
  contractTemplates,
  eventTypes,
  eventTypeTranslations,
  globalSettings,
  holds,
  users,
} from "../db/schema";
import {
  encryptSensitive,
  generateBookingReference,
  generateToken,
  hashToken,
  signContractDownload,
} from "./crypto";
import {
  computeHoldExpiry,
  type DbOrTx,
  expireStaleHolds,
  isExclusionViolation,
  lockArtist,
  maxActiveHoldsPerEmail,
  preferredLabel,
  prepareValidatedSlots,
  queueBookingExpiredEmail,
  queueInquiryCreatedNotifications,
  type RequestContext,
  toRangeSql,
} from "./helpers";
import { normalizeEmailForMatch, normalizePhoneForMatch, type IdentityKey } from "./identity";
import { dispatchOutbox, queueNotification } from "./notifications";
import { formatMoney, manualPaymentProvider } from "./payments";
import { renderContractPdf } from "./pdf";
import { removeContractPdf, storeContractPdf } from "./storage";
import { verifyTurnstile } from "./turnstile";
import { bookingShareUrl, contractSignUrl, dashboardBookingUrl } from "./urls";
import { promoteWaitlist } from "./waitlist";
import {
  buildInquiryWhatsAppMessage,
  buildWhatsAppUrl,
  formatBucharestDateTime,
  formatSlotSummary,
} from "./whatsapp";

export { expireStaleHolds, isExclusionViolation, type RequestContext };

const contractRetentionYears = 5;

class RollbackResult<T> extends Error {
  constructor(readonly payload: T) {
    super("Rollback with domain result");
  }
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
  if (input.website?.trim()) return { ok: false, code: "bot_check_failed" };

  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const canonicalEmail = normalizeEmailForMatch(input.clientEmail);
  const normalizedPhone = normalizePhoneForMatch(input.clientPhone);

  const humanOk = approvalDelivery.getStore() !== undefined || await verifyTurnstile(input.turnstileToken, ctx.ip);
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

      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${canonicalEmail}, 0))`);
      await lockArtist(tx, artist.id);
      const validated = await prepareValidatedSlots(tx, artist.id, input.slots, now, { city: input.locationCity });
      if (!validated.ok) return { ok: false, code: "invalid_slot" };

      // Free stale holds overlapping the candidate blocked ranges in this same transaction.
      const lazilyExpired = await expireStaleHolds(
        tx,
        {
          artistId: artist.id,
          ranges: validated.prepared.map((s) => ({ start: s.blockedStart, end: s.blockedEnd })),
        },
        now,
        requestId,
        ctx.ip,
      );
      for (const expired of lazilyExpired) {
        if (expired.holdKind !== "waitlist_offer") {
          const mailId = await queueBookingExpiredEmail(tx, expired);
          if (mailId) outboxIds.push(mailId);
        }
      }

      // Give existing verified requests priority. A competing insert must not roll
      // back a just-reserved offer, so detect that case before the insert.
      const promotion = await promoteWaitlist(tx, artist.id, { now, requestId, deferDelivery: outboxIds,
        freedRanges: validated.prepared.map(s => ({start:s.blockedStart,end:s.blockedEnd})) });
      if (promotion.promotedEntryIds.length) return { ok: false, code: "slot_taken" };

      // Cap active non-confirmed holds per canonical contact email to deter hold-squatting.
      const [{ activeCount }] = await tx.select({
        activeCount: sql<number>`count(*)::int`,
      }).from(bookings)
        .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
        .where(and(
          sql`coalesce(${bookings.canonicalEmail}, lower(${bookings.clientEmail})) = ${canonicalEmail}`,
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
        canonicalEmail,
        clientPhone: normalizedPhone || input.clientPhone,
        normalizedPhone: normalizedPhone || null,
        clientLocale: input.locale,
        eventDate: earliestSlot.eventDate,
        locationCity: input.locationCity,
        locationVenue: input.locationVenue || null,
        status: "inquiry",
        source: approvalDelivery.getStore() ? "mcp" : "web",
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

      const share = deliveryToken();
      await tx.insert(bookingShareTokens).values({
        bookingId: booking.id,
        tokenHash: share.hash,
        scope: "read",
      });

      const confirmToken = deliveryToken();
      const declineToken = deliveryToken();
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

      const queued = await queueInquiryCreatedNotifications(tx, {
        bookingId: booking.id,
        reference,
        artistName: artist.displayName,
        artistEmail: artist.artistEmail,
        artistLocale: artist.artistLocale,
        notifyEmail: validated.notifyEmail,
        clientEmail: input.clientEmail,
        clientLocale: input.locale,
        locationCity: input.locationCity,
        eventTypeLabels,
        slots: validated.prepared,
        expiresAt,
        shareNonce: share.nonce,
        confirmNonce: confirmToken.nonce,
        declineNonce: declineToken.nonce,
      });
      outboxIds.push(...queued);

      const shareUrl = bookingShareUrl(input.locale, share.raw);
      const clientEventLabel = preferredLabel(eventTypeLabels, input.locale)?.label ?? "";
      const whatsappUrl = validated.notifyWhatsapp
        ? buildWhatsAppUrl(
          artist.whatsappPhone,
          buildInquiryWhatsAppMessage({
            locale: input.locale,
            reference,
            artistName: artist.displayName,
            slots: validated.prepared,
            eventType: clientEventLabel,
            city: input.locationCity,
            shareUrl,
          }),
        )
        : null;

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

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export async function recordWhatsAppClick(db: DbOrTx, rawShareToken: string, now = Date.now()) {
  if (!rawShareToken || rawShareToken.length > 128) return false;
  const hash = hashToken(rawShareToken);
  return db.transaction(async (tx) => {
  const [token] = await tx.select({
    bookingId: bookingShareTokens.bookingId,
  }).from(bookingShareTokens).where(and(
    eq(bookingShareTokens.tokenHash, hash),
    eq(bookingShareTokens.scope, "read"),
    isNull(bookingShareTokens.revokedAt),
    sql`(expires_at IS NULL OR expires_at > ${new Date(now).toISOString()}::timestamptz)`,
  ));
  if (!token) return false;
  const iso = new Date(now).toISOString();
  await tx.update(bookings).set({
    details: sql`coalesce(${bookings.details}, '{}'::jsonb) || jsonb_build_object('whatsappClickedAt', ${iso}::text)`,
  }).where(eq(bookings.id, token.bookingId));
  await tx.insert(auditLog).values({actorType:"client", entityType:"booking", entityId:token.bookingId,
    action:"booking.whatsapp_clicked",requestId:crypto.randomUUID()});
  return true;
  });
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
  let expiredPromote: { artistId: string } | null = null;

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

      if (input.slots?.length) {
        const [owner] = await tx.select({ id: bookings.artistId }).from(bookings).where(eq(bookings.id, bookingId));
        if (owner) await lockArtist(tx, owner.id);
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
      if (expired.length) {
        for (const item of expired) {
          if (item.holdKind !== "waitlist_offer") {
            const mailId = await queueBookingExpiredEmail(tx, item);
            if (mailId) outboxIds.push(mailId);
          }
        }
        expiredPromote = { artistId: row.artistId };
        return { ok: false, code: "expired" };
      }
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
        const validated = await prepareValidatedSlots(tx, row.artistId, input.slots, now, { city: row.locationCity, omitBookingId: bookingId });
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

        const previous = await tx.delete(bookingSlots).where(eq(bookingSlots.bookingId, bookingId))
          .returning({ id: bookingSlots.id, range: bookingSlots.eventRange,
            start: sql<number>`extract(epoch from lower(event_range))*1000`.mapWith(Number) });
        previous.sort((a,b) => a.start-b.start);
        const same = validated.prepared.map(slot => {
          const index = previous.findIndex(item => item.start === slot.start);
          return index >= 0 ? previous.splice(index, 1)[0].id : undefined;
        });
        if (previous.length) {
          const [{count}] = await tx.select({count: sql<number>`count(*)::int`}).from(auditLog)
            .where(eq(auditLog.entityId, bookingId));
          await tx.insert(calendarSlotCancellations).values(previous.map(s => ({
            slotId: s.id, bookingId, artistId: row.artistId, eventRange: s.range, sequence: count + 1,
          })));
        }
        await tx.insert(bookingSlots).values(validated.prepared.map((slot,i) => ({
          id: same[i],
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

      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "artist_confirmed" })
        .where(and(eq(holds.bookingId, bookingId), isNull(holds.releasedAt)));
      await tx.update(bookingActionTokens).set({ usedAt: nowDate })
        .where(and(eq(bookingActionTokens.bookingId, bookingId), isNull(bookingActionTokens.usedAt)));

      const nextFee = input.feeMinor !== undefined ? input.feeMinor : row.feeMinor;
      const nextAvans = input.avansAmountMinor !== undefined ? input.avansAmountMinor : row.avansAmountMinor;
      const nextCurrency = input.currency !== undefined ? input.currency : row.currency;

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

      const contractTok = deliveryToken();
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
            "To finalize your booking, please review and sign the contract using the private link below, then complete the deposit before the deadline.",
            paymentReq.instructions,
          ],
          links: [{ label: "Complete and sign contract", url: contractSignUrl(row.clientLocale, "MAIL_TOKEN"), nonce: contractTok.nonce }],
        } : {
          subject: `${row.artistName} a confirmat rezervarea (${row.reference})`,
          heading: `${row.artistName} a confirmat data — pașii următori`,
          paragraphs: [
            `Solicitarea ${row.reference} este reținută pentru tine până la ${deadlineLabel} (ora României).`,
            `Oraș: ${row.locationCity}\nProgram:\n${schedule}`,
            "Pentru a finaliza rezervarea, te rugăm să completezi și să semnezi contractul folosind linkul privat de mai jos, apoi să achiți avansul înainte de termen.",
            paymentReq.instructions,
          ],
          links: [{ label: "Completează și semnează contractul", url: contractSignUrl(row.clientLocale, "MAIL_TOKEN"), nonce: contractTok.nonce }],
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

    if (outboxIds.length) {
      await dispatchOutbox(db, outboxIds);
    }
    if (expiredPromote) {
      const targetArtist: { artistId: string } = expiredPromote;
      await promoteWaitlist(db, targetArtist.artistId, ctx);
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
  let freed: { artistId: string; ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] } | null = null;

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
      artistId: bookings.artistId,
      reference: bookings.reference,
      artistUserId: artists.userId,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      canonicalEmail: bookings.canonicalEmail,
      clientPhone: bookings.clientPhone,
      normalizedPhone: bookings.normalizedPhone,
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

    const slotRanges = await tx.select({
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, bookingId));

    const identity: IdentityKey = {
      canonicalEmail: row.canonicalEmail ?? normalizeEmailForMatch(row.clientEmail),
      normalizedPhone: row.normalizedPhone ?? normalizePhoneForMatch(row.clientPhone),
    };
    const expired = await expireStaleHolds(tx, { bookingId }, now, requestId, ctx.ip);
    if (expired.length) {
      freed = { artistId: row.artistId, ranges: slotRanges, excludeIdentities: [identity] };
      return { ok: false, code: "expired" };
    }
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

    freed = { artistId: row.artistId, ranges: slotRanges, excludeIdentities: [identity] };
    return { ok: true, bookingId };
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  if (freed) {
    const released: { artistId: string; ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] } = freed;
    await promoteWaitlist(db, released.artistId, {
      ...ctx,
      freedRanges: released.ranges,
      excludeIdentities: released.excludeIdentities,
    });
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
    notifyEmail: artistSettings.notifyEmail,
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
    .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
    .where(eq(bookings.id, tok.bookingId));

  if (!meta) return { ok: false, code: "not_found" };
  if (meta.status !== "held") {
    return { ok: false, code: meta.status === "expired" ? "expired" : "invalid_state" };
  }

  const templates = await db.select().from(contractTemplates)
    .where(and(eq(contractTemplates.status, "published"),
      localDemo() || process.env.NODE_ENV === "test" ? undefined : sql`approved_by IS NOT NULL AND approved_at IS NOT NULL`))
    .orderBy(desc(contractTemplates.version));
  const template = templates.find((t) => t.locale === meta.clientLocale)
    ?? templates.find((t) => t.locale === "ro")
    ?? templates[0];
  if (!template) return { ok: false, code: "no_template" };

  if (!payload || typeof payload !== "object" || !("reviewedHash" in payload)
    || payload.reviewedHash !== template.contentHash || !("templateId" in payload) || payload.templateId !== template.id)
    return {ok:false, code:"invalid_input"};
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
    // Sensitive identifiers must never enter a downloadable or emailed PDF.
  };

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
  let expiredPromote = false;
  let result: SignContractResult;
  try {
    result = await db.transaction(async (tx): Promise<SignContractResult> => {
      const [locked] = await tx.select({ status: bookings.status })
        .from(bookings).where(eq(bookings.id, meta.id)).for("update");
      if (!locked) return { ok: false, code: "not_found" };

      const expired = await expireStaleHolds(tx, { bookingId: meta.id }, now, requestId, ctx.ip);
      if (expired.length) {
        expiredPromote = true;
        return { ok: false, code: "expired" };
      }
      if (locked.status !== "held") return { ok: false, code: "invalid_state" };

      const [active] = await tx.select({id:contractTemplates.id}).from(contractTemplates).where(and(
        eq(contractTemplates.locale, template.locale),eq(contractTemplates.status,"published")
      )).orderBy(desc(contractTemplates.version)).limit(1).for("share");
      if (active?.id !== template.id) return {ok:false, code:"invalid_input"};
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

      if (meta.notifyEmail !== false) {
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
      }

      const download = signContractDownload(contract.id, 300, now);
      return { ok: true, contractId: contract.id, pdfSha256: sha256, downloadPath: download.path };
    });
  } catch (error) {
    await removeContractPdf(pdfKey);
    throw error;
  }

  if (!result.ok) {
    await removeContractPdf(pdfKey);
    if (expiredPromote) {
      await promoteWaitlist(db, meta.artistId, ctx);
    }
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
  let freed: { artistId: string; ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] } | null = null;

  const result = await db.transaction(async (tx): Promise<CancelBookingResult> => {
    const [row] = await tx.select({
      id: bookings.id,
      artistId: bookings.artistId,
      reference: bookings.reference,
      artistUserId: artists.userId,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      canonicalEmail: bookings.canonicalEmail,
      clientPhone: bookings.clientPhone,
      normalizedPhone: bookings.normalizedPhone,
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

    const slotRanges = await tx.select({
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, bookingId));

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

    const identity: IdentityKey = {
      canonicalEmail: row.canonicalEmail ?? normalizeEmailForMatch(row.clientEmail),
      normalizedPhone: row.normalizedPhone ?? normalizePhoneForMatch(row.clientPhone),
    };
    freed = { artistId: row.artistId, ranges: slotRanges, excludeIdentities: [identity] };
    return { ok: true, bookingId };
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  if (result.ok && freed) {
    const released: { artistId: string; ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] } = freed;
    await promoteWaitlist(db, released.artistId, {
      ...ctx,
      freedRanges: released.ranges,
      excludeIdentities: released.excludeIdentities,
    });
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

    if (row.expiresAt.getTime() <= now) {
      const expired = await expireStaleHolds(tx, { bookingId }, now, requestId);
      for (const item of expired) {
        await queueBookingExpiredEmail(tx, item);
        await promoteWaitlist(tx, item.artistId, { now, requestId, deferDelivery: [] });
      }
      return { ok: false, code: "invalid_state" };
    }
    const baseMs = row.expiresAt.getTime();
    const desiredMs = baseMs + extraHours * 3_600_000;
    const nextExpiry = new Date(earliest?.start ? Math.min(desiredMs, earliest.start) : desiredMs);

    if (nextExpiry.getTime() <= baseMs) return { ok: false, code: "invalid_state" };
    if (row.status === "inquiry") await tx.update(bookingActionTokens).set({ expiresAt: nextExpiry })
      .where(and(eq(bookingActionTokens.bookingId, bookingId), isNull(bookingActionTokens.usedAt)));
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
