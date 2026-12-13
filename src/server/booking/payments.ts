import { and, eq, isNull, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import type { Actor } from "../artists";
import { artists, artistSettings, auditLog, bookings, bookingSlots, holds, payments, users } from "../db/schema";
import { dispatchOutbox, queueNotification } from "./notifications";
import { type DbOrTx, queueBookingExpiredEmail } from "./helpers";
import { dashboardBookingUrl } from "./urls";
import { promoteWaitlist } from "./waitlist";
import { formatSlotSummary } from "./whatsapp";

export interface Money {
  amountMinor: number | null;
  currency: string | null;
}

export interface BookingRef {
  id: string;
  reference: string;
  artistId: string;
  locale: Locale;
}

export interface PaymentRequest {
  provider: "manual" | "stripe";
  instructions: string;
  providerRef?: string;
}

export interface PaymentProvider {
  readonly key: "manual" | "stripe";
  requestAvans(booking: BookingRef, amount: Money): Promise<PaymentRequest>;
  refund(paymentId: string, amount: Money): Promise<void>;
}

export function formatMoney(amount: Money, locale: Locale): string | null {
  if (amount.amountMinor == null || !amount.currency) return null;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: amount.currency,
  }).format(amount.amountMinor / 100);
}

export const manualPaymentProvider: PaymentProvider = {
  key: "manual",
  async requestAvans(booking, amount) {
    const formatted = formatMoney(amount, booking.locale);
    const instructions = booking.locale === "en"
      ? formatted
        ? `Please settle the deposit (${formatted}) directly as agreed with the artist/agency, quoting reference ${booking.reference}. Once received, your booking will be marked confirmed.`
        : `Please settle the agreed deposit with the artist/agency, quoting reference ${booking.reference}. Once received, your booking will be marked confirmed.`
      : formatted
        ? `Te rugăm să achiți avansul (${formatted}) conform detaliilor stabilite cu artistul/agenția, menționând referința ${booking.reference}. După încasare, rezervarea va fi marcată ca confirmată.`
        : `Te rugăm să achiți avansul stabilit împreună cu artistul/agenția, menționând referința ${booking.reference}. După încasare, rezervarea va fi marcată ca confirmată.`;
    return { provider: "manual", instructions };
  },
  async refund() {
    // Manual refunds are settled outside the platform in Phase 1.
  },
};

export type MarkAvansPaidSource = {
  provider: "manual" | "stripe";
  actor?: Actor;
  actorId?: string;
  providerRef?: string;
  amountMinor?: number | null;
  currency?: "RON" | "EUR" | null;
  requestId?: string;
  ip?: string | null;
  now?: number;
};

export type MarkAvansPaidResult =
  | { ok: true; bookingId: string; paymentId: string }
  | { ok: false; code: "forbidden" | "not_found" | "expired" | "already_confirmed" | "invalid_state" };

// The ONLY place a booking transitions from contract_signed to confirmed.
export async function markAvansPaid(
  db: DbOrTx,
  bookingId: string,
  source: MarkAvansPaidSource,
): Promise<MarkAvansPaidResult> {
  if (source.provider === "manual" && !source.actor) {
    return { ok: false, code: "forbidden" };
  }
  const now = source.now ?? Date.now();
  const nowDate = new Date(now);
  const requestId = source.requestId ?? crypto.randomUUID();
  const outboxIds: string[] = [];
  let expiredArtistId: string | null = null;

  const result = await db.transaction(async (tx): Promise<MarkAvansPaidResult> => {
    const [row] = await tx.select({
      id: bookings.id,
      reference: bookings.reference,
      artistId: bookings.artistId,
      artistUserId: artists.userId,
      artistName: artists.displayName,
      artistEmail: users.email,
      artistLocale: users.locale,
      notifyEmail: artistSettings.notifyEmail,
      clientName: bookings.clientName,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
      locationCity: bookings.locationCity,
      status: bookings.status,
      avansAmountMinor: bookings.avansAmountMinor,
      currency: bookings.currency,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .innerJoin(users, eq(users.id, artists.userId))
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .where(eq(bookings.id, bookingId))
      .for("update", { of: bookings });

    if (!row) return { ok: false, code: "not_found" };
    if (source.provider === "manual" && source.actor?.role !== "admin" && row.artistUserId !== source.actor?.id) {
      return { ok: false, code: "forbidden" };
    }
    if (row.status === "confirmed") return { ok: false, code: "already_confirmed" };

    const [activeHold] = await tx.select().from(holds)
      .where(and(eq(holds.bookingId, bookingId), isNull(holds.releasedAt)));

    // Lazy expiry check inside the write transaction.
    if (activeHold && activeHold.expiresAt.getTime() <= now && ["inquiry", "held", "contract_signed"].includes(row.status)) {
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "expired" })
        .where(eq(holds.id, activeHold.id));
      await tx.update(bookings).set({ status: "expired" }).where(eq(bookings.id, bookingId));
      await tx.insert(auditLog).values({
        actorType: "system",
        action: "booking.expired",
        entityType: "booking",
        entityId: bookingId,
        before: { status: row.status },
        after: { status: "expired" },
        requestId,
        ip: source.ip ?? null,
      });
      const expiredMail = await queueBookingExpiredEmail(tx, {
        bookingId,
        reference: row.reference,
        artistName: row.artistName,
        clientEmail: row.clientEmail,
        clientLocale: row.clientLocale,
        previousStatus: row.status,
      });
      if (expiredMail) outboxIds.push(expiredMail);
      expiredArtistId = row.artistId;
      return { ok: false, code: "expired" };
    }

    if (row.status !== "contract_signed") {
      return { ok: false, code: "invalid_state" };
    }

    if (activeHold) {
      await tx.update(holds).set({ releasedAt: nowDate, releaseReason: "avans_paid" })
        .where(eq(holds.id, activeHold.id));
    }

    const amountMinor = source.amountMinor !== undefined ? source.amountMinor : row.avansAmountMinor;
    const currency = source.currency !== undefined ? source.currency : row.currency;

    // Cascades to booking_slots.status = 'confirmed' via slot_matches_booking FK.
    await tx.update(bookings).set({
      status: "confirmed",
      avansAmountMinor: amountMinor,
      currency,
    }).where(eq(bookings.id, bookingId));

    const markedBy = source.actor?.id ?? source.actorId ?? null;
    const [payment] = await tx.insert(payments).values({
      bookingId,
      kind: "avans",
      amountMinor,
      currency,
      provider: source.provider,
      providerRef: source.providerRef?.trim() || null,
      status: "paid",
      paidAt: nowDate,
      markedBy,
    }).returning({ id: payments.id });

    await tx.insert(auditLog).values({
      actorType: source.provider === "stripe" ? "system" : source.actor!.role,
      actorId: markedBy,
      action: "booking.avans_paid",
      entityType: "booking",
      entityId: bookingId,
      before: { status: "contract_signed" },
      after: { status: "confirmed", provider: source.provider, paymentId: payment.id },
      requestId,
      ip: source.ip ?? null,
    });

    const slots = await tx.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, bookingId));

    const clientSchedule = slots.map((s) => formatSlotSummary(s, row.clientLocale)).join("\n");
    const artistSchedule = slots.map((s) => formatSlotSummary(s, row.artistLocale)).join("\n");
    const dashboardUrl = dashboardBookingUrl(row.artistLocale, bookingId);

    const clientNotice = await queueNotification(tx, {
      kind: "booking_confirmed_client",
      to: row.clientEmail,
      locale: row.clientLocale,
      dedupeKey: `confirmed:client:${bookingId}:${payment.id}`,
      payload: row.clientLocale === "en" ? {
        subject: `Booking confirmed — ${row.reference}`,
        heading: `Your booking with ${row.artistName} is confirmed`,
        paragraphs: [
          `We recorded your deposit for booking ${row.reference}. Your date is now locked in.`,
          `City: ${row.locationCity}\nSchedule (Romania time):\n${clientSchedule}`,
        ],
      } : {
        subject: `Rezervare confirmată — ${row.reference}`,
        heading: `Rezervarea ta pentru ${row.artistName} este confirmată`,
        paragraphs: [
          `Avansul pentru rezervarea ${row.reference} a fost înregistrat. Data este acum confirmată ferm.`,
          `Oraș: ${row.locationCity}\nProgram (ora României):\n${clientSchedule}`,
        ],
      },
    });
    if (clientNotice) outboxIds.push(clientNotice);

    if (row.notifyEmail !== false) {
      const artistNotice = await queueNotification(tx, {
        kind: "booking_confirmed_artist",
        to: row.artistEmail,
        locale: row.artistLocale,
        dedupeKey: `confirmed:artist:${bookingId}:${payment.id}`,
        payload: row.artistLocale === "en" ? {
          subject: `Booking confirmed (${row.reference})`,
          heading: `Deposit paid — booking ${row.reference} confirmed`,
          paragraphs: [
            `The deposit for ${row.reference} has been marked paid.`,
            `City: ${row.locationCity}\nSchedule (Romania time):\n${artistSchedule}`,
          ],
          links: [{ label: "Open booking in dashboard", url: dashboardUrl }],
        } : {
          subject: `Rezervare confirmată (${row.reference})`,
          heading: `Avans înregistrat — rezervarea ${row.reference} este confirmată`,
          paragraphs: [
            `Avansul pentru rezervarea ${row.reference} a fost marcat ca achitat.`,
            `Oraș: ${row.locationCity}\nProgram (ora României):\n${artistSchedule}`,
          ],
          links: [{ label: "Deschide rezervarea în panou", url: dashboardUrl }],
        },
      });
      if (artistNotice) outboxIds.push(artistNotice);
    }

    return { ok: true, bookingId, paymentId: payment.id };
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  if (expiredArtistId) {
    await promoteWaitlist(db, expiredArtistId, { now, requestId, ip: source.ip });
  }
  return result;
}
