import { deliveryToken } from "./crypto";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { WaitlistClaimInput, WaitlistJoinInput } from "../../booking-schema";
import type { Actor } from "../artists";
import {
  artists,
  artistSettings,
  auditLog,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  eventTypes,
  eventTypeTranslations,
  globalSettings,
  holds,
  users,
  waitlistEntries,
} from "../db/schema";
import { generateBookingReference, hashToken } from "./crypto";
import {
  computeHoldExpiry,
  type DbOrTx,
  expireStaleHolds,
  isExclusionViolation,
  isUniqueViolation,
  preferredLabel,
  lockArtist,
  prepareValidatedSlots,
  queueInquiryCreatedNotifications,
  type RequestContext,
  toRangeSql,
  type Tx,
} from "./helpers";
import { type IdentityKey, normalizeEmailForMatch, normalizePhoneForMatch } from "./identity";
import { dispatchOutbox, queueNotification } from "./notifications";
import { verifyTurnstile } from "./turnstile";
import { bookingShareUrl, waitlistClaimUrl, waitlistVerifyUrl, waitlistWithdrawUrl } from "./urls";
import {
  buildInquiryWhatsAppMessage,
  buildWhatsAppUrl,
  formatBucharestDateTime,
  formatSlotSummary,
} from "./whatsapp";

const defaultVerifyTtlHours = 2;
const defaultMaxActiveWaitlistPerEmail = 5;
const defaultMaxUnverifiedPerDay = 20;

function verifyTtlHours() {
  const parsed = Number(process.env.WAITLIST_VERIFY_TTL_HOURS);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultVerifyTtlHours;
}

function maxActiveWaitlistPerEmail() {
  const parsed = Number(process.env.MAX_ACTIVE_WAITLIST_PER_EMAIL);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultMaxActiveWaitlistPerEmail;
}

function maxUnverifiedPerDay() {
  const parsed = Number(process.env.MAX_UNVERIFIED_WAITLIST_PER_DAY);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultMaxUnverifiedPerDay;
}

async function hasActiveOverlap(
  tx: Tx,
  artistId: string,
  blockedStart: number,
  blockedEnd: number,
  nowDate: Date,
): Promise<boolean> {
  const [{ count }] = await tx.select({
    count: sql<number>`count(*)::int`,
  }).from(bookingSlots)
    .leftJoin(holds, and(eq(holds.bookingId, bookingSlots.bookingId), isNull(holds.releasedAt)))
    .where(and(
      eq(bookingSlots.artistId, artistId),
      or(
        eq(bookingSlots.status, "confirmed"),
        and(
          or(
            inArray(bookingSlots.status, ["inquiry", "held", "contract_signed"]),
            and(eq(bookingSlots.status, "draft"), eq(bookingSlots.isWaitlistOffer, true)),
          ),
          isNotNull(holds.id),
          gt(holds.expiresAt, nowDate),
        ),
      ),
      sql`${bookingSlots.blockedRange} && ${toRangeSql(blockedStart, blockedEnd)}`,
    ));
  return count > 0;
}

export type JoinWaitlistResult =
  | { ok: true; entryId: string; aheadCount: number }
  | {
    ok: false;
    code:
      | "bot_check_failed"
      | "artist_not_found"
      | "waitlist_disabled"
      | "invalid_slot"
      | "slot_free"
      | "already_booked"
      | "duplicate_contact"
      | "already_waiting"
      | "too_many_entries";
  };

export async function joinWaitlist(
  db: DbOrTx,
  input: WaitlistJoinInput,
  ctx: RequestContext = {},
): Promise<JoinWaitlistResult> {
  if (input.website?.trim()) return { ok: false, code: "bot_check_failed" };

  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const canonicalEmail = normalizeEmailForMatch(input.clientEmail);
  const normalizedPhone = normalizePhoneForMatch(input.clientPhone);

  const humanOk = await verifyTurnstile(input.turnstileToken, ctx.ip);
  if (!humanOk) return { ok: false, code: "bot_check_failed" };

  const outboxIds: string[] = [];
  let result: JoinWaitlistResult;

  try {
    result = await db.transaction(async (tx): Promise<JoinWaitlistResult> => {
      const [artist] = await tx.select({
        id: artists.id,
        displayName: artists.displayName,
        waitlistEnabled: artistSettings.waitlistEnabled,
      }).from(artists)
        .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
        .where(and(eq(artists.slug, input.artistSlug), eq(artists.isPublic, true)));

      if (!artist) return { ok: false, code: "artist_not_found" };
      if (artist.waitlistEnabled === false) return { ok: false, code: "waitlist_disabled" };

      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${canonicalEmail}, 0))`);
      await lockArtist(tx, artist.id);
      const validated = await prepareValidatedSlots(tx, artist.id, [input.slot], now, { requireDestination: true, city: input.locationCity });
      if (!validated.ok) return { ok: false, code: "invalid_slot" };
      const slot = validated.prepared[0];

      // Lazily free stale holds before deciding whether the slot is still blocked.
      await expireStaleHolds(
        tx,
        { artistId: artist.id, ranges: [{ start: slot.blockedStart, end: slot.blockedEnd }] },
        now,
        requestId,
        ctx.ip,
      );

      const blocked = await hasActiveOverlap(tx, artist.id, slot.blockedStart, slot.blockedEnd, nowDate);
      if (!blocked) return { ok: false, code: "slot_free" };

      // Own-booking guard: block the holder (by canonical email or normalized phone) from waitlisting their own booked range.
      const ownBookingMatches = await tx.select({
        canonicalEmail: bookings.canonicalEmail,
        clientEmail: bookings.clientEmail,
      }).from(bookingSlots)
        .innerJoin(bookings, eq(bookings.id, bookingSlots.bookingId))
        .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
        .where(and(
          eq(bookingSlots.artistId, artist.id),
          or(
            eq(bookingSlots.status, "confirmed"),
            and(
              inArray(bookingSlots.status, ["inquiry", "held", "contract_signed"]),
              isNotNull(holds.id),
              gt(holds.expiresAt, nowDate),
            ),
          ),
          sql`${bookingSlots.blockedRange} && ${toRangeSql(slot.blockedStart, slot.blockedEnd)}`,
          or(
            sql`coalesce(${bookings.canonicalEmail}, lower(${bookings.clientEmail})) = ${canonicalEmail}`,
            ...(normalizedPhone ? [eq(bookings.normalizedPhone, normalizedPhone)] : []),
          ),
        ));
      if (ownBookingMatches.length > 0) {
        const emailMatched = ownBookingMatches.some(
          (row) => (row.canonicalEmail ?? normalizeEmailForMatch(row.clientEmail)) === canonicalEmail,
        );
        return { ok: false, code: emailMatched ? "already_booked" : "duplicate_contact" };
      }

      // Prevent the same person from holding multiple waitlist entries on the same artist/date via email aliases or phone reuse.
      const existingWaitlistMatches = await tx.select({
        canonicalEmail: waitlistEntries.canonicalEmail,
        clientEmail: waitlistEntries.clientEmail,
      }).from(waitlistEntries).where(and(
        eq(waitlistEntries.artistId, artist.id),
        eq(waitlistEntries.eventDate, slot.eventDate),
        inArray(waitlistEntries.status, ["waiting", "offered"]),
        or(
          sql`coalesce(${waitlistEntries.canonicalEmail}, lower(${waitlistEntries.clientEmail})) = ${canonicalEmail}`,
          ...(normalizedPhone ? [eq(waitlistEntries.normalizedPhone, normalizedPhone)] : []),
        ),
      ));
      if (existingWaitlistMatches.length > 0) {
        const emailMatched = existingWaitlistMatches.some(
          (row) => (row.canonicalEmail ?? normalizeEmailForMatch(row.clientEmail)) === canonicalEmail,
        );
        return { ok: false, code: emailMatched ? "already_waiting" : "duplicate_contact" };
      }

      const [{ activeCount }] = await tx.select({
        activeCount: sql<number>`count(*)::int`,
      }).from(waitlistEntries).where(and(
        sql`coalesce(${waitlistEntries.canonicalEmail}, lower(${waitlistEntries.clientEmail})) = ${canonicalEmail}`,
        inArray(waitlistEntries.status, ["waiting", "offered"]),
      ));
      if (activeCount >= maxActiveWaitlistPerEmail()) {
        return { ok: false, code: "too_many_entries" };
      }

      const [{ unverifiedCount }] = await tx.select({
        unverifiedCount: sql<number>`count(*)::int`,
      }).from(waitlistEntries).where(and(
        eq(waitlistEntries.artistId, artist.id),
        eq(waitlistEntries.eventDate, slot.eventDate),
        eq(waitlistEntries.status, "waiting"),
        isNull(waitlistEntries.emailVerifiedAt),
        or(isNull(waitlistEntries.verifyExpiresAt), gt(waitlistEntries.verifyExpiresAt, nowDate)),
      ));
      if (unverifiedCount >= maxUnverifiedPerDay()) {
        return { ok: false, code: "too_many_entries" };
      }

      const verifyTok = deliveryToken();
      const withdrawTok = deliveryToken();
      const verifyExpiresAt = new Date(now + verifyTtlHours() * 3_600_000);

      const [entry] = await tx.insert(waitlistEntries).values({
        artistId: artist.id,
        eventDate: slot.eventDate,
        locationCity: input.locationCity,
        requestedRange: toRangeSql(slot.start, slot.end) as unknown as string,
        clientName: input.clientName,
        clientEmail: input.clientEmail,
        canonicalEmail,
        clientPhone: normalizedPhone || input.clientPhone,
        normalizedPhone: normalizedPhone || null,
        locale: input.locale,
        status: "waiting",
        createdAt: nowDate,
        verifyTokenHash: verifyTok.hash,
        verifyExpiresAt,
        withdrawTokenHash: withdrawTok.hash,
      }).returning({ id: waitlistEntries.id });

      const [{ aheadCount }] = await tx.select({
        aheadCount: sql<number>`count(*)::int`,
      }).from(waitlistEntries).where(and(
        eq(waitlistEntries.artistId, artist.id),
        eq(waitlistEntries.eventDate, slot.eventDate),
        inArray(waitlistEntries.status, ["waiting", "offered"]),
        isNotNull(waitlistEntries.emailVerifiedAt),
        sql`${waitlistEntries.id} <> ${entry.id}`,
      ));

      await tx.insert(auditLog).values({
        actorType: "client",
        action: "waitlist.joined",
        entityType: "waitlist_entry",
        entityId: entry.id,
        after: { status: "waiting", eventDate: slot.eventDate },
        requestId,
        ip: ctx.ip ?? null,
      });

      const verifyUrl = waitlistVerifyUrl(input.locale, "MAIL_TOKEN");
      const withdrawUrl = waitlistWithdrawUrl(input.locale, "MAIL_TOKEN");
      const schedule = formatSlotSummary(slot, input.locale);

      const mailId = await queueNotification(tx, {
        kind: "waitlist_verify_client",
        to: input.clientEmail,
        locale: input.locale,
        dedupeKey: `waitlist:verify:${entry.id}`,
        payload: input.locale === "en" ? {
          subject: `Confirm your waiting list spot — ${artist.displayName}`,
          heading: `Confirm your waiting list spot for ${artist.displayName}`,
          paragraphs: [
            `Requested interval (Romania time): ${schedule}`,
            "Press the confirmation button on the link below to activate your spot in the queue. If the interval opens up, you will receive a priority offer.",
          ],
          links: [
            { label: "Confirm waiting list spot", url: verifyUrl, nonce: verifyTok.nonce },
            { label: "Leave waiting list", url: withdrawUrl, nonce: withdrawTok.nonce },
          ],
        } : {
          subject: `Confirmă poziția pe lista de așteptare — ${artist.displayName}`,
          heading: `Confirmă înscrierea pe lista de așteptare pentru ${artist.displayName}`,
          paragraphs: [
            `Interval solicitat (ora României): ${schedule}`,
            "Deschide linkul de mai jos și apasă butonul de confirmare pentru a-ți activa poziția pe lista de așteptare. Dacă intervalul se eliberează, vei primi o ofertă prioritară.",
          ],
          links: [
            { label: "Confirmă poziția pe lista de așteptare", url: verifyUrl, nonce: verifyTok.nonce },
            { label: "Retrage-te de pe lista de așteptare", url: withdrawUrl, nonce: withdrawTok.nonce },
          ],
        },
      });
      if (mailId) outboxIds.push(mailId);

      return { ok: true, entryId: entry.id, aheadCount };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, code: "already_waiting" };
    throw error;
  }

  if (result.ok && outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export async function inspectWaitlistVerifyToken(db: Pick<DbOrTx, "select">, rawToken: string, now = Date.now()) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [row] = await db.select({
    id: waitlistEntries.id,
    artistName: artists.displayName,
    artistSlug: artists.slug,
    eventDate: waitlistEntries.eventDate,
    start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    status: waitlistEntries.status,
    emailVerifiedAt: waitlistEntries.emailVerifiedAt,
    verifyExpiresAt: waitlistEntries.verifyExpiresAt,
  }).from(waitlistEntries)
    .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
    .where(eq(waitlistEntries.verifyTokenHash, hash));

  if (!row) return null;
  return {
    artistName: row.artistName,
    artistSlug: row.artistSlug,
    eventDate: row.eventDate,
    start: row.start,
    end: row.end,
    status: row.status,
    alreadyVerified: Boolean(row.emailVerifiedAt),
    expired: Boolean(row.verifyExpiresAt && row.verifyExpiresAt.getTime() <= now) && !row.emailVerifiedAt,
  };
}

export type VerifyWaitlistResult =
  | { ok: true; entryId: string; artistSlug: string; aheadCount: number }
  | { ok: false; code: "not_found" | "expired" | "invalid_state" };

export async function verifyWaitlistEntry(
  db: DbOrTx,
  rawToken: string,
  ctx: RequestContext = {},
): Promise<VerifyWaitlistResult> {
  if (!rawToken || rawToken.length > 128) return { ok: false, code: "not_found" };
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const hash = hashToken(rawToken);

  let promoteTarget: { artistId: string; start: number; end: number } | null = null;

  const result = await db.transaction(async (tx): Promise<VerifyWaitlistResult> => {
    const [row] = await tx.select({
      id: waitlistEntries.id,
      artistId: waitlistEntries.artistId,
      artistSlug: artists.slug,
      eventDate: waitlistEntries.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      status: waitlistEntries.status,
      createdAt: waitlistEntries.createdAt,
      emailVerifiedAt: waitlistEntries.emailVerifiedAt,
      verifyExpiresAt: waitlistEntries.verifyExpiresAt,
    }).from(waitlistEntries)
      .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
      .where(eq(waitlistEntries.verifyTokenHash, hash))
      .for("update", { of: waitlistEntries });

    if (!row) return { ok: false, code: "not_found" };
    if (row.status !== "waiting" && row.status !== "offered") {
      return { ok: false, code: "invalid_state" };
    }
    if (!row.emailVerifiedAt) {
      if (row.verifyExpiresAt && row.verifyExpiresAt.getTime() <= now) {
        return { ok: false, code: "expired" };
      }
      await tx.update(waitlistEntries).set({ emailVerifiedAt: nowDate })
        .where(eq(waitlistEntries.id, row.id));
      await tx.insert(auditLog).values({
        actorType: "client",
        action: "waitlist.email_verified",
        entityType: "waitlist_entry",
        entityId: row.id,
        after: { status: row.status, emailVerified: true },
        requestId,
        ip: ctx.ip ?? null,
      });
      if (row.status === "waiting") {
        promoteTarget = { artistId: row.artistId, start: row.start, end: row.end };
      }
    }

    const [{ aheadCount }] = await tx.select({
      aheadCount: sql<number>`count(*)::int`,
    }).from(waitlistEntries).where(and(
      eq(waitlistEntries.artistId, row.artistId),
      eq(waitlistEntries.eventDate, row.eventDate),
      inArray(waitlistEntries.status, ["waiting", "offered"]),
      isNotNull(waitlistEntries.emailVerifiedAt),
      lt(waitlistEntries.createdAt, row.createdAt),
    ));

    return { ok: true, entryId: row.id, artistSlug: row.artistSlug, aheadCount };
  });

  // If the previously blocking hold already freed up before verification, offer immediately.
  if (result.ok && promoteTarget) {
    const target: { artistId: string; start: number; end: number } = promoteTarget;
    await promoteWaitlist(db, target.artistId, {
      ...ctx,
      freedRanges: [{ start: target.start, end: target.end }],
    });
  }
  return result;
}

export async function inspectWaitlistWithdrawToken(db: Pick<DbOrTx, "select">, rawToken: string) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [row] = await db.select({
    id: waitlistEntries.id,
    artistName: artists.displayName,
    artistSlug: artists.slug,
    eventDate: waitlistEntries.eventDate,
    start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    status: waitlistEntries.status,
  }).from(waitlistEntries)
    .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
    .where(eq(waitlistEntries.withdrawTokenHash, hash));
  return row ?? null;
}

export type WithdrawWaitlistResult =
  | { ok: true; entryId: string }
  | { ok: false; code: "not_found" | "invalid_state" };

export async function withdrawWaitlistEntry(
  db: DbOrTx,
  target: { withdrawToken: string } | { entryId: string; clientEmail: string },
  ctx: RequestContext = {},
): Promise<WithdrawWaitlistResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  let freed: { artistId: string; start: number; end: number; identity: IdentityKey } | null = null;

  const result = await db.transaction(async (tx): Promise<WithdrawWaitlistResult> => {
    const predicate = "withdrawToken" in target
      ? eq(waitlistEntries.withdrawTokenHash, hashToken(target.withdrawToken))
      : and(
        eq(waitlistEntries.id, target.entryId),
        sql`lower(${waitlistEntries.clientEmail}) = lower(${target.clientEmail})`,
      );

    const [row] = await tx.select({
      id: waitlistEntries.id,
      artistId: waitlistEntries.artistId,
      status: waitlistEntries.status,
      clientEmail: waitlistEntries.clientEmail,
      canonicalEmail: waitlistEntries.canonicalEmail,
      clientPhone: waitlistEntries.clientPhone,
      normalizedPhone: waitlistEntries.normalizedPhone,
      offerBookingId: waitlistEntries.offerBookingId,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    }).from(waitlistEntries).where(predicate).for("update");

    if (!row) return { ok: false, code: "not_found" };
    if (row.status !== "waiting" && row.status !== "offered") {
      return { ok: false, code: "invalid_state" };
    }

    if (row.status === "offered" && row.offerBookingId) {
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "withdrawn" })
        .where(and(eq(holds.bookingId, row.offerBookingId), isNull(holds.releasedAt)));
      // Cascades booking_slots.status = 'cancelled', freeing the exclusion constraint.
      await tx.update(bookings).set({ status: "cancelled" })
        .where(and(eq(bookings.id, row.offerBookingId), eq(bookings.status, "draft")));
      freed = {
        artistId: row.artistId,
        start: row.start,
        end: row.end,
        identity: {
          canonicalEmail: row.canonicalEmail ?? normalizeEmailForMatch(row.clientEmail),
          normalizedPhone: row.normalizedPhone ?? normalizePhoneForMatch(row.clientPhone),
        },
      };
    }

    await tx.update(waitlistEntries).set({
      status: "withdrawn",
      claimTokenHash: null,
    }).where(eq(waitlistEntries.id, row.id));

    await tx.insert(auditLog).values({
      actorType: "client",
      action: "waitlist.withdrawn",
      entityType: "waitlist_entry",
      entityId: row.id,
      before: { status: row.status },
      after: { status: "withdrawn" },
      requestId,
      ip: ctx.ip ?? null,
    });

    return { ok: true, entryId: row.id };
  });

  if (result.ok && freed) {
    const released: { artistId: string; start: number; end: number; identity: IdentityKey } = freed;
    await promoteWaitlist(db, released.artistId, {
      ...ctx,
      freedRanges: [{ start: released.start, end: released.end }],
      excludeIdentities: [released.identity],
    });
  }
  return result;
}

export type PromoteWaitlistResult = {
  promotedEntryIds: string[];
  closedEntryIds: string[];
};

export async function promoteWaitlist(
  db: DbOrTx,
  artistId: string,
  options: RequestContext & {
    deferDelivery?: string[];
    freedRanges?: readonly { start: number; end: number }[];
    excludeIdentities?: readonly IdentityKey[];
  } = {},
): Promise<PromoteWaitlistResult> {
  const now = options.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = options.requestId ?? crypto.randomUUID();
  const outboxIds: string[] = [];

  const result = await db.transaction(async (tx): Promise<PromoteWaitlistResult> => {
    await lockArtist(tx, artistId);
    const [artist] = await tx.select({
      id: artists.id,
      displayName: artists.displayName,
      waitlistEnabled: artistSettings.waitlistEnabled,
    }).from(artists)
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .where(eq(artists.id, artistId));

    if (!artist || artist.waitlistEnabled === false) {
      return { promotedEntryIds: [], closedEntryIds: [] };
    }

    const overlapCondition = options.freedRanges?.length
      ? or(...options.freedRanges.map((r) => sql`${waitlistEntries.requestedRange} && ${toRangeSql(r.start, r.end)}`))
      : undefined;

    const candidates = await tx.select({
      locationCity: waitlistEntries.locationCity,
      id: waitlistEntries.id,
      eventDate: waitlistEntries.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      clientName: waitlistEntries.clientName,
      clientEmail: waitlistEntries.clientEmail,
      canonicalEmail: waitlistEntries.canonicalEmail,
      clientPhone: waitlistEntries.clientPhone,
      normalizedPhone: waitlistEntries.normalizedPhone,
      locale: waitlistEntries.locale,
    }).from(waitlistEntries).where(and(
      eq(waitlistEntries.artistId, artistId),
      eq(waitlistEntries.status, "waiting"),
      isNotNull(waitlistEntries.emailVerifiedAt),
      ...(overlapCondition ? [overlapCondition] : []),
    )).orderBy(asc(waitlistEntries.createdAt), asc(waitlistEntries.id))
      .for("update", { skipLocked: true });

    const excluded = options.excludeIdentities ?? [];
    const promotedEntryIds: string[] = [];
    const closedEntryIds: string[] = [];

    for (const candidate of candidates) {
      const candEmail = candidate.canonicalEmail ?? normalizeEmailForMatch(candidate.clientEmail);
      const candPhone = candidate.normalizedPhone ?? normalizePhoneForMatch(candidate.clientPhone);
      const isSelfSquat = excluded.some(
        (ex) => (ex.canonicalEmail && candEmail === ex.canonicalEmail)
          || (ex.normalizedPhone && candPhone && candPhone === ex.normalizedPhone),
      );
      if (isSelfSquat) continue;
      if (candidate.start <= now) {
        await tx.update(waitlistEntries).set({ status: "closed" }).where(eq(waitlistEntries.id, candidate.id));
        await tx.insert(auditLog).values({
          actorType: "system",
          action: "waitlist.closed",
          entityType: "waitlist_entry",
          entityId: candidate.id,
          before: { status: "waiting" },
          after: { status: "closed" },
          requestId,
          ip: options.ip ?? null,
        });
        closedEntryIds.push(candidate.id);
        continue;
      }

      const validated = await prepareValidatedSlots(
        tx,
        artistId,
        [{ eventDate: candidate.eventDate, start: candidate.start, end: candidate.end }],
        now, { city: candidate.locationCity ?? undefined },
      );
      if (!validated.ok) continue;
      const slot = validated.prepared[0];

      // Lazily release any stale holds overlapping this candidate.
      await expireStaleHolds(
        tx,
        { artistId, ranges: [{ start: slot.blockedStart, end: slot.blockedEnd }] },
        now,
        requestId,
        options.ip,
      );

      const stillBlocked = await hasActiveOverlap(tx, artistId, slot.blockedStart, slot.blockedEnd, nowDate);
      if (stillBlocked) continue;

      const expiresAt = computeHoldExpiry(now, validated.waitlistClaimHours, slot.start);
      if (expiresAt.getTime() <= now) continue;

      // Reserve the range via a savepoint so a concurrent exclusion collision safely skips without aborting tx.
      const spName = `wl_${promotedEntryIds.length}`;
      const rawTx = tx as unknown as { execute?: (q: ReturnType<typeof sql>) => Promise<unknown> };
      const useSavepoint = typeof rawTx.execute === "function";
      if (useSavepoint) await rawTx.execute!(sql.raw(`SAVEPOINT ${spName}`));

      try {
        const reference = generateBookingReference();
        const [offerBooking] = await tx.insert(bookings).values({
          reference,
          artistId,
          clientName: candidate.clientName,
          clientEmail: candidate.clientEmail,
          canonicalEmail: candEmail,
          clientPhone: candPhone || candidate.clientPhone,
          normalizedPhone: candPhone || null,
          clientLocale: candidate.locale,
          eventDate: slot.eventDate,
          locationCity: candidate.locationCity ?? "",
          status: "draft",
          source: "web",
          details: { waitlistEntryId: candidate.id },
        }).returning({ id: bookings.id });

        // Postgres GiST exclusion constraint booking_slots_no_overlap reserves this slot atomically.
        await tx.insert(bookingSlots).values({
          bookingId: offerBooking.id,
          artistId,
          eventDate: slot.eventDate,
          eventRange: toRangeSql(slot.start, slot.end) as unknown as string,
          blockedRange: toRangeSql(slot.blockedStart, slot.blockedEnd) as unknown as string,
          status: "draft",
          isWaitlistOffer: true,
        });

        await tx.insert(holds).values({
          bookingId: offerBooking.id,
          kind: "waitlist_offer",
          expiresAt,
        });

        const claimTok = deliveryToken();
        await tx.update(waitlistEntries).set({
          status: "offered",
          offeredAt: nowDate,
          claimExpiresAt: expiresAt,
          claimTokenHash: claimTok.hash,
          offerBookingId: offerBooking.id,
        }).where(eq(waitlistEntries.id, candidate.id));

        await tx.insert(auditLog).values({
          actorType: "system",
          action: "waitlist.offered",
          entityType: "waitlist_entry",
          entityId: candidate.id,
          before: { status: "waiting" },
          after: {
            status: "offered",
            offerBookingId: offerBooking.id,
            claimExpiresAt: expiresAt.toISOString(),
          },
          requestId,
          ip: options.ip ?? null,
        });

        const claimUrl = waitlistClaimUrl(candidate.locale, "MAIL_TOKEN");
        const schedule = formatSlotSummary(slot, candidate.locale);
        const deadlineLabel = formatBucharestDateTime(expiresAt, candidate.locale);

        const mailId = await queueNotification(tx, {
          kind: "waitlist_offer_client",
          to: candidate.clientEmail,
          locale: candidate.locale,
          dedupeKey: `waitlist:offer:${candidate.id}:${offerBooking.id}`,
          payload: candidate.locale === "en" ? {
            subject: `A spot opened up with ${artist.displayName}!`,
            heading: `Your requested interval with ${artist.displayName} is now available`,
            paragraphs: [
              `Interval (Romania time): ${schedule}`,
              `This slot is held exclusively for you until ${deadlineLabel}. Claim it using the one-time link below to send your booking inquiry to the artist.`,
            ],
            links: [{ label: "Claim interval & send inquiry", url: claimUrl, nonce: claimTok.nonce }],
          } : {
            subject: `S-a eliberat un interval la ${artist.displayName}!`,
            heading: `Intervalul solicitat pentru ${artist.displayName} s-a eliberat`,
            paragraphs: [
              `Interval (ora României): ${schedule}`,
              `Intervalul este reținut exclusiv pentru tine până la ${deadlineLabel}. Folosește linkul de mai jos pentru a revendica data și a trimite solicitarea către artist.`,
            ],
            links: [{ label: "Revendică intervalul și trimite solicitarea", url: claimUrl, nonce: claimTok.nonce }],
          },
        });
        if (mailId) outboxIds.push(mailId);

        if (useSavepoint) await rawTx.execute!(sql.raw(`RELEASE SAVEPOINT ${spName}`));
        promotedEntryIds.push(candidate.id);
      } catch (error) {
        if (useSavepoint && isExclusionViolation(error)) {
          await rawTx.execute!(sql.raw(`ROLLBACK TO SAVEPOINT ${spName}`));
          continue;
        }
        throw error;
      }
    }

    return { promotedEntryIds, closedEntryIds };
  });

  if (options.deferDelivery) options.deferDelivery.push(...outboxIds);
  else if (outboxIds.length) await dispatchOutbox(db, outboxIds);
  return result;
}

export async function inspectWaitlistClaimToken(db: Pick<DbOrTx, "select">, rawClaimToken: string, now = Date.now()) {
  if (!rawClaimToken || rawClaimToken.length > 128) return null;
  const hash = hashToken(rawClaimToken);
  const [row] = await db.select({
    id: waitlistEntries.id,
    artistName: artists.displayName,
    artistSlug: artists.slug,
    eventDate: waitlistEntries.eventDate,
    start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    clientName: waitlistEntries.clientName,
    clientEmail: waitlistEntries.clientEmail,
    clientPhone: waitlistEntries.clientPhone,
    locale: waitlistEntries.locale,
    status: waitlistEntries.status,
    claimExpiresAt: waitlistEntries.claimExpiresAt,
  }).from(waitlistEntries)
    .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
    .where(eq(waitlistEntries.claimTokenHash, hash));

  if (!row) return null;
  return {
    artistName: row.artistName,
    artistSlug: row.artistSlug,
    eventDate: row.eventDate,
    start: row.start,
    end: row.end,
    clientName: row.clientName,
    locale: row.locale,
    status: row.status,
    claimExpiresAt: row.claimExpiresAt?.toISOString() ?? null,
    expired: row.status !== "offered" || !row.claimExpiresAt || row.claimExpiresAt.getTime() <= now,
  };
}

export type ClaimWaitlistResult =
  | {
    ok: true;
    bookingId: string;
    reference: string;
    shareToken: string;
    shareUrl: string;
    whatsappUrl: string | null;
    expiresAt: string;
  }
  | { ok: false; code: "not_found" | "expired" | "invalid_state" | "invalid_event_type" };

export async function claimWaitlistOffer(
  db: DbOrTx,
  rawClaimToken: string,
  input: WaitlistClaimInput,
  ctx: RequestContext = {},
): Promise<ClaimWaitlistResult> {
  if (!rawClaimToken || rawClaimToken.length > 128) return { ok: false, code: "not_found" };
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const hash = hashToken(rawClaimToken);
  const outboxIds: string[] = [];
  let expiredPromotionTarget: { artistId: string; start: number; end: number; identity: IdentityKey } | null = null;

  const result = await db.transaction(async (tx): Promise<ClaimWaitlistResult> => {
    const [owner] = await tx.select({ id: waitlistEntries.artistId }).from(waitlistEntries)
      .where(eq(waitlistEntries.claimTokenHash,hash));
    if (owner) await lockArtist(tx,owner.id);
    const [entry] = await tx.select({
      id: waitlistEntries.id,
      artistId: waitlistEntries.artistId,
      eventDate: waitlistEntries.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      clientName: waitlistEntries.clientName,
      clientEmail: waitlistEntries.clientEmail,
      canonicalEmail: waitlistEntries.canonicalEmail,
      clientPhone: waitlistEntries.clientPhone,
      normalizedPhone: waitlistEntries.normalizedPhone,
      locale: waitlistEntries.locale,
      status: waitlistEntries.status,
      claimExpiresAt: waitlistEntries.claimExpiresAt,
      offerBookingId: waitlistEntries.offerBookingId,
    }).from(waitlistEntries).where(eq(waitlistEntries.claimTokenHash, hash)).for("update");

    if (!entry) return { ok: false, code: "not_found" };
    if (entry.status !== "offered" || !entry.offerBookingId) {
      return { ok: false, code: "invalid_state" };
    }

    if (!entry.claimExpiresAt || entry.claimExpiresAt.getTime() <= now || entry.start <= now) {
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
        .where(and(eq(holds.bookingId, entry.offerBookingId), isNull(holds.releasedAt)));
      await tx.update(bookings).set({ status: "expired" })
        .where(and(eq(bookings.id, entry.offerBookingId), eq(bookings.status, "draft")));
      await tx.update(waitlistEntries).set({ status: "lapsed", claimTokenHash: null })
        .where(eq(waitlistEntries.id, entry.id));
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "waitlist.offer_lapsed",
        entityType: "waitlist_entry",
        entityId: entry.id,
        before: { status: "offered" },
        after: { status: "lapsed" },
        requestId,
        ip: ctx.ip ?? null,
      });
      expiredPromotionTarget = {
        artistId: entry.artistId,
        start: entry.start,
        end: entry.end,
        identity: {
          canonicalEmail: entry.canonicalEmail ?? normalizeEmailForMatch(entry.clientEmail),
          normalizedPhone: entry.normalizedPhone ?? normalizePhoneForMatch(entry.clientPhone),
        },
      };
      return { ok: false, code: "expired" };
    }

    const [eventType] = await tx.select({ id: eventTypes.id }).from(eventTypes)
      .where(eq(eventTypes.id, input.eventTypeId));
    if (!eventType) return { ok: false, code: "invalid_event_type" };

    const eventTypeLabels = await tx.select({
      locale: eventTypeTranslations.locale,
      label: eventTypeTranslations.label,
    }).from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, eventType.id));

    const [artist] = await tx.select({
      id: artists.id,
      displayName: artists.displayName,
      whatsappPhone: artists.whatsappPhone,
      artistEmail: users.email,
      artistLocale: users.locale,
      notifyEmail: artistSettings.notifyEmail,
      notifyWhatsapp: artistSettings.notifyWhatsapp,
      inquiryHours: sql<number>`coalesce(${artistSettings.inquiryHours}, ${globalSettings.inquiryHours})`.mapWith(Number),
    }).from(artists)
      .innerJoin(users, eq(users.id, artists.userId))
      .crossJoin(globalSettings)
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .where(eq(artists.id, entry.artistId));
    if (!artist) return { ok: false, code: "not_found" };

    const [offerBooking] = await tx.select({
      id: bookings.id,
      reference: bookings.reference,
      status: bookings.status,
    }).from(bookings).where(eq(bookings.id, entry.offerBookingId)).for("update");
    if (!offerBooking || offerBooking.status !== "draft") {
      return { ok: false, code: "invalid_state" };
    }

    const accepted = await prepareValidatedSlots(tx, entry.artistId, [entry], now,
      { city: input.locationCity, omitBookingId: entry.offerBookingId });
    if (!accepted.ok) return { ok: false, code: "invalid_state" };
    const inquiryExpiresAt = computeHoldExpiry(now, artist.inquiryHours, entry.start);

    // Release the waitlist_offer hold and transition booking draft -> inquiry atomically.
    await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "claimed" })
      .where(and(eq(holds.bookingId, offerBooking.id), isNull(holds.releasedAt)));

    // Cascades booking_slots.status = 'inquiry' without ever releasing exclusion protection.
    await tx.update(bookings).set({
      status: "inquiry",
      eventTypeId: eventType.id,
      locationCity: input.locationCity,
      locationVenue: input.locationVenue || null,
      details: {
        ...(input.message ? { message: input.message } : {}),
        fromWaitlistEntryId: entry.id,
      },
      inquirySentAt: nowDate,
    }).where(eq(bookings.id, offerBooking.id));

    await tx.update(bookingSlots).set({ isWaitlistOffer: false })
      .where(eq(bookingSlots.bookingId, offerBooking.id));

    await tx.insert(holds).values({
      bookingId: offerBooking.id,
      kind: "inquiry",
      expiresAt: inquiryExpiresAt,
    });

    const share = deliveryToken();
    await tx.insert(bookingShareTokens).values({
      bookingId: offerBooking.id,
      tokenHash: share.hash,
      scope: "read",
    });

    const confirmToken = deliveryToken();
    const declineToken = deliveryToken();
    await tx.insert(bookingActionTokens).values([
      {
        bookingId: offerBooking.id,
        purpose: "artist_confirm",
        tokenHash: confirmToken.hash,
        expiresAt: inquiryExpiresAt,
        createdFor: "artist",
      },
      {
        bookingId: offerBooking.id,
        purpose: "artist_decline",
        tokenHash: declineToken.hash,
        expiresAt: inquiryExpiresAt,
        createdFor: "artist",
      },
    ]);

    await tx.update(waitlistEntries).set({
      status: "claimed",
      claimTokenHash: null,
    }).where(eq(waitlistEntries.id, entry.id));

    await tx.insert(auditLog).values([
      {
        actorType: "client",
        action: "waitlist.claimed",
        entityType: "waitlist_entry",
        entityId: entry.id,
        before: { status: "offered" },
        after: { status: "claimed", bookingId: offerBooking.id },
        requestId,
        ip: ctx.ip ?? null,
      },
      {
        actorType: "client",
        action: "booking.inquiry_created",
        entityType: "booking",
        entityId: offerBooking.id,
        after: {
          status: "inquiry",
          slotCount: 1,
          expiresAt: inquiryExpiresAt.toISOString(),
          fromWaitlistEntryId: entry.id,
        },
        requestId,
        ip: ctx.ip ?? null,
      },
    ]);

    const slot = { eventDate: entry.eventDate, start: entry.start, end: entry.end };
    const queued = await queueInquiryCreatedNotifications(tx, {
      bookingId: offerBooking.id,
      reference: offerBooking.reference,
      artistName: artist.displayName,
      artistEmail: artist.artistEmail,
      artistLocale: artist.artistLocale,
      notifyEmail: artist.notifyEmail !== false,
      clientEmail: entry.clientEmail,
      clientLocale: entry.locale,
      locationCity: input.locationCity,
      eventTypeLabels,
      slots: [slot],
      expiresAt: inquiryExpiresAt,
      shareNonce: share.nonce,
      confirmNonce: confirmToken.nonce,
      declineNonce: declineToken.nonce,
    });
    outboxIds.push(...queued);

    const shareUrl = bookingShareUrl(entry.locale, share.raw);
    const clientEventLabel = preferredLabel(eventTypeLabels, entry.locale)?.label ?? "";
    const whatsappUrl = artist.notifyWhatsapp !== false
      ? buildWhatsAppUrl(
        artist.whatsappPhone,
        buildInquiryWhatsAppMessage({
          locale: entry.locale,
          reference: offerBooking.reference,
          artistName: artist.displayName,
          slots: [slot],
          eventType: clientEventLabel,
          city: input.locationCity,
          shareUrl,
        }),
      )
      : null;

    return {
      ok: true,
      bookingId: offerBooking.id,
      reference: offerBooking.reference,
      shareToken: share.raw,
      shareUrl,
      whatsappUrl,
      expiresAt: inquiryExpiresAt.toISOString(),
    };
  });

  if (expiredPromotionTarget) {
    const target: { artistId: string; start: number; end: number; identity: IdentityKey } = expiredPromotionTarget;
    await promoteWaitlist(db, target.artistId, {
      ...ctx,
      freedRanges: [{ start: target.start, end: target.end }],
      excludeIdentities: [target.identity],
    });
  }
  if (result.ok && outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return result;
}

export type OverrideWaitlistResult =
  | { ok: true; entryId: string; claimExpiresAt: string }
  | { ok: false; code: "forbidden" | "not_found" | "invalid_state" | "invalid_slot" | "slot_taken" };

export async function overrideWaitlistPromotion(
  db: DbOrTx,
  entryId: string,
  actor: Actor,
  reason: string,
  ctx: RequestContext = {},
): Promise<OverrideWaitlistResult> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const cleanReason = reason.trim();
  const outboxIds: string[] = [];

  try {
    const result = await db.transaction(async (tx): Promise<OverrideWaitlistResult> => {
      const [owner] = await tx.select({id:waitlistEntries.artistId}).from(waitlistEntries).where(eq(waitlistEntries.id,entryId));
      if (owner) await lockArtist(tx,owner.id);
      const [row] = await tx.select({
        id: waitlistEntries.id,
        artistId: waitlistEntries.artistId,
        artistUserId: artists.userId,
        locationCity: waitlistEntries.locationCity,
        verified: waitlistEntries.emailVerifiedAt,
        artistName: artists.displayName,
        eventDate: waitlistEntries.eventDate,
        start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
        end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
        clientName: waitlistEntries.clientName,
        clientEmail: waitlistEntries.clientEmail,
        clientPhone: waitlistEntries.clientPhone,
        locale: waitlistEntries.locale,
        status: waitlistEntries.status,
      }).from(waitlistEntries)
        .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
        .where(eq(waitlistEntries.id, entryId))
        .for("update", { of: waitlistEntries });

      if (!row) return { ok: false, code: "not_found" };
      if (actor.role !== "admin" && row.artistUserId !== actor.id) return { ok: false, code: "forbidden" };
      if (!row.verified || row.status !== "waiting") return { ok: false, code: "invalid_state" };

      const validated = await prepareValidatedSlots(
        tx,
        row.artistId,
        [{ eventDate: row.eventDate, start: row.start, end: row.end }],
        now, { city: row.locationCity ?? undefined },
      );
      if (!validated.ok) return { ok: false, code: "invalid_slot" };
      const slot = validated.prepared[0];

      await expireStaleHolds(
        tx,
        { artistId: row.artistId, ranges: [{ start: slot.blockedStart, end: slot.blockedEnd }] },
        now,
        requestId,
        ctx.ip,
      );

      const expiresAt = computeHoldExpiry(now, validated.waitlistClaimHours, slot.start);
      if (expiresAt.getTime() <= now) return { ok: false, code: "invalid_slot" };

      const reference = generateBookingReference();
      const [offerBooking] = await tx.insert(bookings).values({
        reference,
        artistId: row.artistId,
        clientName: row.clientName,
        clientEmail: row.clientEmail,
        canonicalEmail: normalizeEmailForMatch(row.clientEmail),
        clientPhone: normalizePhoneForMatch(row.clientPhone) || row.clientPhone,
        normalizedPhone: normalizePhoneForMatch(row.clientPhone) || null,
        clientLocale: row.locale,
        eventDate: slot.eventDate,
        locationCity: row.locationCity ?? "",
        status: "draft",
        source: "admin",
        details: { waitlistEntryId: row.id, overrideReason: cleanReason },
      }).returning({ id: bookings.id });

      await tx.insert(bookingSlots).values({
        bookingId: offerBooking.id,
        artistId: row.artistId,
        eventDate: slot.eventDate,
        eventRange: toRangeSql(slot.start, slot.end) as unknown as string,
        blockedRange: toRangeSql(slot.blockedStart, slot.blockedEnd) as unknown as string,
        status: "draft",
        isWaitlistOffer: true,
      });

      await tx.insert(holds).values({
        bookingId: offerBooking.id,
        kind: "waitlist_offer",
        expiresAt,
      });

      const claimTok = deliveryToken();
      await tx.update(waitlistEntries).set({
        status: "offered",
        offeredAt: nowDate,
        claimExpiresAt: expiresAt,
        claimTokenHash: claimTok.hash,
        offerBookingId: offerBooking.id,
        emailVerifiedAt: sql`coalesce(${waitlistEntries.emailVerifiedAt}, ${nowDate.toISOString()}::timestamptz)`,
      }).where(eq(waitlistEntries.id, row.id));

      await tx.insert(auditLog).values({
        actorType: actor.role,
        actorId: actor.id,
        action: "waitlist.override_offered",
        entityType: "waitlist_entry",
        entityId: row.id,
        before: { status: "waiting" },
        after: {
          status: "offered",
          offerBookingId: offerBooking.id,
          claimExpiresAt: expiresAt.toISOString(),
          reason: cleanReason,
        },
        requestId,
        ip: ctx.ip ?? null,
      });

      const claimUrl = waitlistClaimUrl(row.locale, "MAIL_TOKEN");
      const schedule = formatSlotSummary(slot, row.locale);
      const deadlineLabel = formatBucharestDateTime(expiresAt, row.locale);

      const mailId = await queueNotification(tx, {
        kind: "waitlist_offer_client",
        to: row.clientEmail,
        locale: row.locale,
        dedupeKey: `waitlist:offer:${row.id}:${offerBooking.id}`,
        payload: row.locale === "en" ? {
          subject: `A spot opened up with ${row.artistName}!`,
          heading: `Your requested interval with ${row.artistName} is now available`,
          paragraphs: [
            `Interval (Romania time): ${schedule}`,
            `This slot is held exclusively for you until ${deadlineLabel}. Claim it using the one-time link below to send your booking inquiry to the artist.`,
          ],
          links: [{ label: "Claim interval & send inquiry", url: claimUrl, nonce: claimTok.nonce }],
        } : {
          subject: `S-a eliberat un interval la ${row.artistName}!`,
          heading: `Intervalul solicitat pentru ${row.artistName} s-a eliberat`,
          paragraphs: [
            `Interval (ora României): ${schedule}`,
            `Intervalul este reținut exclusiv pentru tine până la ${deadlineLabel}. Folosește linkul de mai jos pentru a revendica data și a trimite solicitarea către artist.`,
          ],
          links: [{ label: "Revendică intervalul și trimite solicitarea", url: claimUrl, nonce: claimTok.nonce }],
        },
      });
      if (mailId) outboxIds.push(mailId);

      return { ok: true, entryId: row.id, claimExpiresAt: expiresAt.toISOString() };
    });

    if (result.ok && outboxIds.length) {
      await dispatchOutbox(db, outboxIds);
    }
    return result;
  } catch (error) {
    if (isExclusionViolation(error)) return { ok: false, code: "slot_taken" };
    throw error;
  }
}

export async function listDashboardWaitlist(
  db: Pick<DbOrTx, "select">,
  actor: Actor,
  statusFilter?: typeof waitlistEntries.$inferSelect.status,
) {
  const scope = actor.role === "admin" ? undefined : eq(artists.userId, actor.id);
  const rows = await db.select({
    id: waitlistEntries.id,
    artistId: waitlistEntries.artistId,
    artistName: artists.displayName,
    eventDate: waitlistEntries.eventDate,
    start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
    clientName: waitlistEntries.clientName,
    clientEmail: waitlistEntries.clientEmail,
    clientPhone: waitlistEntries.clientPhone,
    status: waitlistEntries.status,
    createdAt: waitlistEntries.createdAt,
    offeredAt: waitlistEntries.offeredAt,
    claimExpiresAt: waitlistEntries.claimExpiresAt,
    emailVerifiedAt: waitlistEntries.emailVerifiedAt,
  }).from(waitlistEntries)
    .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
    .where(scope ? (statusFilter ? and(scope, eq(waitlistEntries.status, statusFilter)) : scope)
      : (statusFilter ? eq(waitlistEntries.status, statusFilter) : undefined))
    .orderBy(desc(waitlistEntries.createdAt));

  return rows.map((row) => ({
    id: row.id,
    artistId: row.artistId,
    artistName: row.artistName,
    eventDate: row.eventDate,
    start: row.start,
    end: row.end,
    clientName: row.clientName,
    clientEmail: row.clientEmail,
    clientPhone: row.clientPhone,
    status: row.status,
    verified: Boolean(row.emailVerifiedAt),
    createdAt: row.createdAt.toISOString(),
    offeredAt: row.offeredAt?.toISOString() ?? null,
    claimExpiresAt: row.claimExpiresAt?.toISOString() ?? null,
  }));
}
