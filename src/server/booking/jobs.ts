import { and, asc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import {
  artists,
  auditLog,
  bookings,
  bookingSlots,
  clientPortalTokens,
  contracts,
  holds,
  notificationOutbox,
  rateLimitBuckets,
  waitlistEntries,
} from "../db/schema";
import { type DbOrTx, queueBookingExpiredEmail, type RequestContext } from "./helpers";
import { type IdentityKey, normalizeEmailForMatch, normalizePhoneForMatch } from "./identity";
import { dueOutbox, dispatchOutbox, queueNotification } from "./notifications";
import { removeContractPdf } from "./storage";
import { promoteWaitlist } from "./waitlist";
import { formatSlotSummary } from "./whatsapp";

export async function runHoldExpirySweep(db: DbOrTx, ctx: RequestContext = {}) {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const outboxIds: string[] = [];
  const freedByArtist = new Map<string, { ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] }>();

  const expiredIds = await db.transaction(async (tx) => {
    const candidates = await tx.select({
      bookingId: bookings.id,
      holdId: holds.id,
      artistId: bookings.artistId,
      reference: bookings.reference,
      artistName: artists.displayName,
      clientEmail: bookings.clientEmail,
      canonicalEmail: bookings.canonicalEmail,
      clientPhone: bookings.clientPhone,
      normalizedPhone: bookings.normalizedPhone,
      clientLocale: bookings.clientLocale,
      status: bookings.status,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .innerJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(and(
        inArray(bookings.status, ["inquiry", "held", "contract_signed"]),
        lte(holds.expiresAt, nowDate),
      ))
      .orderBy(asc(holds.expiresAt))
      .for("update", { of: bookings, skipLocked: true });

    if (!candidates.length) return [] as string[];

    const ids = candidates.map((c) => c.bookingId);
    const slotRows = await tx.select({
      bookingId: bookingSlots.bookingId,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.blockedRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(inArray(bookingSlots.bookingId, ids));

    for (const item of candidates) {
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
        .where(eq(holds.id, item.holdId));
      // Cascades booking_slots.status = 'expired', releasing the exclusion constraint.
      await tx.update(bookings).set({ status: "expired" }).where(eq(bookings.id, item.bookingId));

      await tx.insert(auditLog).values({
        actorType: "system",
        action: "booking.expired",
        entityType: "booking",
        entityId: item.bookingId,
        before: { status: item.status },
        after: { status: "expired" },
        requestId,
        ip: ctx.ip ?? null,
      });

      const mailId = await queueBookingExpiredEmail(tx, {
        bookingId: item.bookingId,
        reference: item.reference,
        artistName: item.artistName,
        clientEmail: item.clientEmail,
        clientLocale: item.clientLocale,
        previousStatus: item.status,
      });
      if (mailId) outboxIds.push(mailId);

      const entry = freedByArtist.get(item.artistId) ?? { ranges: [], excludeIdentities: [] };
      for (const s of slotRows) {
        if (s.bookingId === item.bookingId) entry.ranges.push({ start: s.start, end: s.end });
      }
      entry.excludeIdentities.push({
        canonicalEmail: item.canonicalEmail ?? normalizeEmailForMatch(item.clientEmail),
        normalizedPhone: item.normalizedPhone ?? normalizePhoneForMatch(item.clientPhone),
      });
      freedByArtist.set(item.artistId, entry);
    }

    return ids;
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }

  let promotedCount = 0;
  for (const [artistId, freed] of freedByArtist) {
    const promoted = await promoteWaitlist(db, artistId, {
      ...ctx,
      freedRanges: freed.ranges,
      excludeIdentities: freed.excludeIdentities,
    });
    promotedCount += promoted.promotedEntryIds.length;
  }

  return { expiredCount: expiredIds.length, promotedCount };
}

export async function runWaitlistSweep(db: DbOrTx, ctx: RequestContext = {}) {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();
  const outboxIds: string[] = [];
  const freedByArtist = new Map<string, { ranges: { start: number; end: number }[]; excludeIdentities: IdentityKey[] }>();

  const { lapsedCount, closedCount } = await db.transaction(async (tx) => {
    const expiredOffers = await tx.select({
      id: waitlistEntries.id,
      artistId: waitlistEntries.artistId,
      artistName: artists.displayName,
      eventDate: waitlistEntries.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      clientEmail: waitlistEntries.clientEmail,
      canonicalEmail: waitlistEntries.canonicalEmail,
      clientPhone: waitlistEntries.clientPhone,
      normalizedPhone: waitlistEntries.normalizedPhone,
      locale: waitlistEntries.locale,
      offerBookingId: waitlistEntries.offerBookingId,
    }).from(waitlistEntries)
      .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
      .where(and(
        eq(waitlistEntries.status, "offered"),
        lte(waitlistEntries.claimExpiresAt, nowDate),
      ))
      .orderBy(asc(waitlistEntries.claimExpiresAt))
      .for("update", { of: waitlistEntries, skipLocked: true });

    for (const offer of expiredOffers) {
      if (offer.offerBookingId) {
        await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
          .where(and(eq(holds.bookingId, offer.offerBookingId), isNull(holds.releasedAt)));
        await tx.update(bookings).set({ status: "expired" })
          .where(and(eq(bookings.id, offer.offerBookingId), eq(bookings.status, "draft")));
      }

      await tx.update(waitlistEntries).set({
        status: "lapsed",
        claimTokenHash: null,
      }).where(eq(waitlistEntries.id, offer.id));

      await tx.insert(auditLog).values({
        actorType: "system",
        action: "waitlist.offer_lapsed",
        entityType: "waitlist_entry",
        entityId: offer.id,
        before: { status: "offered" },
        after: { status: "lapsed" },
        requestId,
        ip: ctx.ip ?? null,
      });

      const schedule = formatSlotSummary({ eventDate: offer.eventDate, start: offer.start, end: offer.end }, offer.locale);
      const mailId = await queueNotification(tx, {
        kind: "waitlist_lapsed_client",
        to: offer.clientEmail,
        locale: offer.locale,
        dedupeKey: `waitlist:lapsed:${offer.id}`,
        payload: offer.locale === "en" ? {
          subject: `Waitlist offer expired — ${offer.artistName}`,
          heading: `Your waiting list offer for ${offer.artistName} has expired`,
          paragraphs: [
            `The claim window for ${schedule} ended, so the offer has been released to the next person in line.`,
            "You can rejoin the waiting list or check the artist’s calendar if you are still interested.",
          ],
        } : {
          subject: `Ofertă listă de așteptare expirată — ${offer.artistName}`,
          heading: `Oferta ta pentru ${offer.artistName} a expirat`,
          paragraphs: [
            `Fereastra de revendicare pentru ${schedule} s-a încheiat, iar oferta a fost eliberată pentru următoarea persoană de pe listă.`,
            "Poți verifica din nou calendarul artistului sau te poți reînscrie pe lista de așteptare.",
          ],
        },
      });
      if (mailId) outboxIds.push(mailId);

      const entry = freedByArtist.get(offer.artistId) ?? { ranges: [], excludeIdentities: [] };
      entry.ranges.push({ start: offer.start, end: offer.end });
      entry.excludeIdentities.push({
        canonicalEmail: offer.canonicalEmail ?? normalizeEmailForMatch(offer.clientEmail),
        normalizedPhone: offer.normalizedPhone ?? normalizePhoneForMatch(offer.clientPhone),
      });
      freedByArtist.set(offer.artistId, entry);
    }

    // Close waiting entries whose event interval start has already passed.
    const pastWaiting = await tx.select({
      id: waitlistEntries.id,
    }).from(waitlistEntries).where(and(
      eq(waitlistEntries.status, "waiting"),
      sql`lower(${waitlistEntries.requestedRange}) <= ${nowDate.toISOString()}::timestamptz`,
    )).for("update", { skipLocked: true });

    for (const entry of pastWaiting) {
      await tx.update(waitlistEntries).set({ status: "closed" }).where(eq(waitlistEntries.id, entry.id));
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "waitlist.closed",
        entityType: "waitlist_entry",
        entityId: entry.id,
        before: { status: "waiting" },
        after: { status: "closed" },
        requestId,
        ip: ctx.ip ?? null,
      });
    }

    // Close unverified waitlist entries whose email verification window has expired.
    const expiredUnverified = await tx.select({
      id: waitlistEntries.id,
    }).from(waitlistEntries).where(and(
      eq(waitlistEntries.status, "waiting"),
      isNull(waitlistEntries.emailVerifiedAt),
      lte(waitlistEntries.verifyExpiresAt, nowDate),
    )).for("update", { skipLocked: true });

    for (const entry of expiredUnverified) {
      await tx.update(waitlistEntries).set({
        status: "closed",
        verifyTokenHash: null,
      }).where(eq(waitlistEntries.id, entry.id));
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "waitlist.verification_expired",
        entityType: "waitlist_entry",
        entityId: entry.id,
        before: { status: "waiting" },
        after: { status: "closed" },
        requestId,
        ip: ctx.ip ?? null,
      });
    }

    // Clean up expired client portal tokens older than 24h.
    const pruneBefore = new Date(now - 24 * 3_600_000);
    await tx.delete(rateLimitBuckets).where(lt(rateLimitBuckets.expiresAt,nowDate));
    await tx.delete(clientPortalTokens).where(lt(clientPortalTokens.expiresAt, pruneBefore));

    return { lapsedCount: expiredOffers.length, closedCount: pastWaiting.length + expiredUnverified.length };
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }

  let promotedCount = 0;
  for (const [artistId, freed] of freedByArtist) {
    const promoted = await promoteWaitlist(db, artistId, {
      ...ctx,
      freedRanges: freed.ranges,
      excludeIdentities: freed.excludeIdentities,
    });
    promotedCount += promoted.promotedEntryIds.length;
  }

  return { lapsedCount, closedCount, promotedCount };
}

export async function runCompletionSweep(db: DbOrTx, ctx: RequestContext = {}) {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();

  const completedIds = await db.transaction(async (tx) => {
    const due = await tx.select({
      id: bookings.id,
    }).from(bookings).where(and(
      eq(bookings.status, "confirmed"),
      sql`EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = ${bookings.id})`,
      sql`NOT EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = ${bookings.id} AND upper(s.blocked_range) > ${nowDate.toISOString()}::timestamptz)`,
    )).for("update", { skipLocked: true });

    for (const row of due) {
      // Cascades booking_slots.status = 'completed'.
      await tx.update(bookings).set({ status: "completed" }).where(eq(bookings.id, row.id));
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "booking.completed",
        entityType: "booking",
        entityId: row.id,
        before: { status: "confirmed" },
        after: { status: "completed" },
        requestId,
        ip: ctx.ip ?? null,
      });
    }
    return due.map((d) => d.id);
  });

  return { completedCount: completedIds.length };
}

export async function runOutboxRetrySweep(db: DbOrTx) {
  const pending = await db.select({
    id: notificationOutbox.id,
  }).from(notificationOutbox).where(dueOutbox()).orderBy(asc(notificationOutbox.availableAt)).limit(50);

  if (!pending.length) return { sent: 0, failed: 0 };
  return dispatchOutbox(db, pending.map((r) => r.id));
}

export async function runRetentionPurgeJob(db: DbOrTx, ctx: RequestContext = {}) {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = ctx.requestId ?? crypto.randomUUID();

  const purgedIds = await db.transaction(async (tx) => {
    const due = await tx.select({
      id: contracts.id,
      bookingId: contracts.bookingId,
      hasSensitive: sql<boolean>`${contracts.sensitiveValues} IS NOT NULL`,
    }).from(contracts).where(and(
      isNull(contracts.purgedAt),
      lte(contracts.retentionUntil, nowDate),
    )).for("update", { skipLocked: true });

    for (const row of due) {
      await tx.update(contracts).set({
        sensitiveValues: null,
        purgedAt: nowDate,
      }).where(eq(contracts.id, row.id));

      await tx.insert(auditLog).values({
        actorType: "system",
        action: "contract.sensitive_purged",
        entityType: "contract",
        entityId: row.id,
        before: { hadSensitiveValues: row.hasSensitive },
        after: { purgedAt: nowDate.toISOString(), bookingId: row.bookingId },
        requestId,
        ip: ctx.ip ?? null,
      });
    }
    return due.map((d) => d.id);
  });

  // Only process a separately authorized document deadline. A null date is not a deletion policy.
  const dueFiles = await db.select({id: contracts.id, key: contracts.pdfKey}).from(contracts)
    .where(and(isNull(contracts.pdfPurgedAt),lte(contracts.pdfRetentionUntil, nowDate))).limit(25);
  for (const file of dueFiles) {
    if (file.key) await removeContractPdf(file.key);
    await db.transaction(async tx => {
      const updated = await tx.update(contracts).set({pdfKey:null,pdfPurgedAt:nowDate})
        .where(and(eq(contracts.id,file.id),isNull(contracts.pdfPurgedAt))).returning({id: contracts.id});
      if (updated.length) await tx.insert(auditLog).values({
        actorType:"system",action:"contract.pdf_purged",entityType:"contract",entityId:file.id,requestId,
      });
    });
  }
  return { purgedCount: purgedIds.length };
}

export async function runAllSweeps(db: DbOrTx, ctx: RequestContext = {}) {
  const holdsSweep = await runHoldExpirySweep(db, ctx);
  const waitlistSweep = await runWaitlistSweep(db, ctx);
  const completionSweep = await runCompletionSweep(db, ctx);
  const outboxSweep = await runOutboxRetrySweep(db);
  return {
    expiredHolds: holdsSweep.expiredCount,
    lapsedOffers: waitlistSweep.lapsedCount,
    closedWaitlist: waitlistSweep.closedCount,
    promotedWaitlist: holdsSweep.promotedCount + waitlistSweep.promotedCount,
    completedBookings: completionSweep.completedCount,
    retriedEmailsSent: outboxSweep.sent,
    retriedEmailsFailed: outboxSweep.failed,
  };
}
