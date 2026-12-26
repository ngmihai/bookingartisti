import { localDemo } from "../config";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import { parseFieldSchema } from "../../booking-schema";
import type { Actor } from "../artists";
import type { Database } from "../db";
import {
  artists,
  artistSettings,
  auditLog,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  contracts,
  contractTemplates,
  eventTypes,
  eventTypeTranslations,
  holds,
  payments,
  waitlistEntries,
} from "../db/schema";
import { decryptSensitive, hashToken, signContractDownload } from "./crypto";
import { manualPaymentProvider } from "./payments";
import { bookingShareUrl } from "./urls";
import { buildInquiryWhatsAppMessage, buildWhatsAppUrl } from "./whatsapp";

type Reader = Pick<Database, "select">;
type ReaderWriter = Pick<Database, "select" | "update">;

function preferred<T extends { locale: string }>(rows: readonly T[], locale: Locale) {
  return rows.find((r) => r.locale === locale) ?? rows.find((r) => r.locale === "ro") ?? rows[0];
}

function readDetails(details: unknown): { message?: string; whatsappClickedAt?: string } {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const obj = details as Record<string, unknown>;
  return {
    message: typeof obj.message === "string" ? obj.message : undefined,
    whatsappClickedAt: typeof obj.whatsappClickedAt === "string" ? obj.whatsappClickedAt : undefined,
  };
}

function effectiveStatus(
  status: typeof bookings.$inferSelect.status,
  holdExpiresAt: Date | null | undefined,
  now: number,
) {
  if (
    holdExpiresAt
    && holdExpiresAt.getTime() <= now
    && (status === "inquiry" || status === "held" || status === "contract_signed")
  ) {
    return "expired" as const;
  }
  return status;
}

export async function listEventTypes(db: Reader, locale: Locale) {
  const rows = await db.select({
    id: eventTypes.id,
    key: eventTypes.key,
    locale: eventTypeTranslations.locale,
    label: eventTypeTranslations.label,
  }).from(eventTypes)
    .innerJoin(eventTypeTranslations, eq(eventTypeTranslations.eventTypeId, eventTypes.id))
    .orderBy(asc(eventTypes.key));

  const keys = [...new Set(rows.map((r) => r.id))];
  return keys.map((id) => {
    const group = rows.filter((r) => r.id === id);
    const chosen = preferred(group, locale);
    return { id, key: chosen.key, label: chosen.label };
  });
}

// Read-only share view: NEVER returns client email, phone, venue, ID fields or payment details.
export async function loadShareView(
  db: ReaderWriter,
  rawToken: string,
  locale: Locale,
  now = Date.now(),
) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [tok] = await db.select({
    id: bookingShareTokens.id,
    bookingId: bookingShareTokens.bookingId,
    expiresAt: bookingShareTokens.expiresAt,
  }).from(bookingShareTokens).where(and(
    eq(bookingShareTokens.tokenHash, hash),
    eq(bookingShareTokens.scope, "read"),
    isNull(bookingShareTokens.revokedAt),
  ));
  if (!tok) return null;
  if (tok.expiresAt && tok.expiresAt.getTime() <= now) return null;

  await db.update(bookingShareTokens).set({ lastViewedAt: new Date(now) }).where(eq(bookingShareTokens.id, tok.id));

  const [row] = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistName: artists.displayName,
    artistSlug: artists.slug,
    whatsappPhone: artists.whatsappPhone,
    notifyWhatsapp: artistSettings.notifyWhatsapp,
    locationCity: bookings.locationCity,
    eventTypeId: bookings.eventTypeId,
    status: bookings.status,
    details: bookings.details,
    declinedReason: bookings.artistDeclinedReason,
    holdExpiresAt: holds.expiresAt,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .where(eq(bookings.id, tok.bookingId));

  if (!row) return null;

  const [slots, eventTypeRows] = await Promise.all([
    db.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, row.id)).orderBy(asc(bookingSlots.eventDate)),
    row.eventTypeId
      ? db.select({ locale: eventTypeTranslations.locale, label: eventTypeTranslations.label })
        .from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, row.eventTypeId))
      : Promise.resolve([]),
  ]);

  const status = effectiveStatus(row.status, row.holdExpiresAt, now);
  const eventType = preferred(eventTypeRows, locale)?.label ?? "";
  const shareUrl = bookingShareUrl(locale, rawToken);

  const whatsappUrl = status === "inquiry" && row.notifyWhatsapp !== false
    ? buildWhatsAppUrl(
      row.whatsappPhone,
      buildInquiryWhatsAppMessage({
        locale,
        reference: row.reference,
        artistName: row.artistName,
        slots,
        eventType,
        city: row.locationCity,
        shareUrl,
      }),
    )
    : null;

  const details = readDetails(row.details);

  return {
    reference: row.reference,
    artistName: row.artistName,
    artistSlug: row.artistSlug,
    status,
    locationCity: row.locationCity,
    eventType,
    slots,
    expiresAt: status === "inquiry" || status === "held" || status === "contract_signed"
      ? row.holdExpiresAt?.toISOString() ?? null
      : null,
    declinedReason: status === "declined" ? row.declinedReason : null,
    whatsappUrl,
    whatsappClicked: Boolean(details.whatsappClickedAt),
    shareUrl,
  };
}

// Read-only review for the one-time email link page (never mutates on GET).
export async function inspectActionToken(db: Reader, rawToken: string, locale: Locale, now = Date.now()) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [tok] = await db.select().from(bookingActionTokens)
    .where(eq(bookingActionTokens.tokenHash, hash));
  if (!tok) return null;

  const [row] = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistName: artists.displayName,
    clientName: bookings.clientName,
    locationCity: bookings.locationCity,
    eventTypeId: bookings.eventTypeId,
    status: bookings.status,
    details: bookings.details,
    holdExpiresAt: holds.expiresAt,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .where(eq(bookings.id, tok.bookingId));

  if (!row) return null;

  const [slots, eventTypeRows] = await Promise.all([
    db.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, row.id)).orderBy(asc(bookingSlots.eventDate)),
    row.eventTypeId
      ? db.select({ locale: eventTypeTranslations.locale, label: eventTypeTranslations.label })
        .from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, row.eventTypeId))
      : Promise.resolve([]),
  ]);

  const status = effectiveStatus(row.status, row.holdExpiresAt, now);
  const details = readDetails(row.details);

  return {
    purpose: tok.purpose,
    alreadyUsed: Boolean(tok.usedAt),
    expired: tok.expiresAt.getTime() <= now || status === "expired",
    bookingId: row.id,
    reference: row.reference,
    artistName: row.artistName,
    clientName: row.clientName,
    locationCity: row.locationCity,
    eventType: preferred(eventTypeRows, locale)?.label ?? "",
    message: details.message ?? "",
    status,
    slots,
    expiresAt: tok.expiresAt.toISOString(),
  };
}

export async function loadContractContext(db: Reader, rawToken: string, now = Date.now()) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [tok] = await db.select({
    bookingId: bookingShareTokens.bookingId,
    expiresAt: bookingShareTokens.expiresAt,
  }).from(bookingShareTokens).where(and(
    eq(bookingShareTokens.tokenHash, hash),
    eq(bookingShareTokens.scope, "contract"),
    isNull(bookingShareTokens.revokedAt),
  ));
  if (!tok) return null;

  const [row] = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistId: bookings.artistId,
    artistName: artists.displayName,
    clientName: bookings.clientName,
    clientEmail: bookings.clientEmail,
    clientPhone: bookings.clientPhone,
    clientLocale: bookings.clientLocale,
    locationCity: bookings.locationCity,
    locationVenue: bookings.locationVenue,
    eventTypeId: bookings.eventTypeId,
    status: bookings.status,
    avansAmountMinor: bookings.avansAmountMinor,
    feeMinor: bookings.feeMinor,
    currency: bookings.currency,
    holdExpiresAt: holds.expiresAt,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .where(eq(bookings.id, tok.bookingId));

  if (!row) return null;

  const status = effectiveStatus(row.status, row.holdExpiresAt, now);
  const [slots, eventTypeRows, existingContracts, templates] = await Promise.all([
    db.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, row.id)).orderBy(asc(bookingSlots.eventDate)),
    row.eventTypeId
      ? db.select({ locale: eventTypeTranslations.locale, label: eventTypeTranslations.label })
        .from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, row.eventTypeId))
      : Promise.resolve([]),
    db.select({
      id: contracts.id,
      signedAt: contracts.signedAt,
      pdfSha256: contracts.pdfSha256,
    }).from(contracts).where(eq(contracts.bookingId, row.id)).orderBy(desc(contracts.signedAt)),
    db.select().from(contractTemplates)
      .where(and(eq(contractTemplates.status, "published"),
      localDemo() || process.env.NODE_ENV === "test" ? undefined : sql`approved_by IS NOT NULL AND approved_at IS NOT NULL`))
      .orderBy(desc(contractTemplates.version)),
  ]);

  const template = templates.find((t) => t.locale === row.clientLocale)
    ?? templates.find((t) => t.locale === "ro")
    ?? templates[0];
  if (!template) return null;

  const fields = parseFieldSchema(template.fieldSchema).filter((f) => f.enabled);
  const paymentReq = await manualPaymentProvider.requestAvans(
    { id: row.id, reference: row.reference, artistId: row.artistId, locale: row.clientLocale },
    { amountMinor: row.avansAmountMinor, currency: row.currency },
  );

  const signed = existingContracts[0];
  return {
    bookingId: row.id,
    reference: row.reference,
    artistName: row.artistName,
    locale: row.clientLocale,
    status,
    expired: Boolean(tok.expiresAt && tok.expiresAt.getTime() <= now) || status === "expired",
    locationCity: row.locationCity,
    eventType: preferred(eventTypeRows, row.clientLocale)?.label ?? "",
    slots,
    expiresAt: row.holdExpiresAt?.toISOString() ?? null,
    paymentInstructions: paymentReq.instructions,
    template: {
      id:template.id, contentHash:template.contentHash,
      key: template.key,
      version: template.version,
      body: template.body,
    },
    fields,
    prefill: {
      client_name: row.clientName,
      client_email: row.clientEmail,
      client_phone: row.clientPhone,
      event_venue: row.locationVenue ?? "",
    } as Record<string, string>,
    signedContract: signed
      ? {
        id: signed.id,
        signedAt: signed.signedAt?.toISOString() ?? null,
        pdfSha256: signed.pdfSha256,
        downloadPath: signContractDownload(signed.id, 300, now).path,
      }
      : null,
  };
}

export async function listDashboardBookings(
  db: Reader,
  actor: Actor,
  statusFilter?: typeof bookings.$inferSelect.status,
  now = Date.now(),
) {
  const scope = actor.role === "admin" ? undefined : eq(artists.userId, actor.id);
  const notDraft = ne(bookings.status, "draft");
  const rows = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistId: bookings.artistId,
    artistName: artists.displayName,
    clientName: bookings.clientName,
    locationCity: bookings.locationCity,
    eventDate: bookings.eventDate,
    status: bookings.status,
    details: bookings.details,
    inquirySentAt: bookings.inquirySentAt,
    holdExpiresAt: holds.expiresAt,
    waitlistOfferStatus: waitlistEntries.status,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .leftJoin(waitlistEntries, eq(waitlistEntries.offerBookingId, bookings.id))
    .where(scope ? and(scope, notDraft) : notDraft)
    .orderBy(desc(bookings.inquirySentAt), asc(bookings.eventDate));

  // Hide unclaimed waitlist offer reservation stubs (offered/lapsed/withdrawn).
  const visibleRows = rows.filter(
    (r) => !r.waitlistOfferStatus || r.waitlistOfferStatus === "claimed",
  );
  if (!visibleRows.length) return [];
  const ids = visibleRows.map((r) => r.id);
  const [slotRows, contractRows, paymentRows] = await Promise.all([
    db.select({
      bookingId: bookingSlots.bookingId,
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(inArray(bookingSlots.bookingId, ids)).orderBy(asc(bookingSlots.eventDate)),
    db.select({ bookingId: contracts.bookingId }).from(contracts).where(inArray(contracts.bookingId, ids)),
    db.select({ bookingId: payments.bookingId, status: payments.status }).from(payments).where(inArray(payments.bookingId, ids)),
  ]);

  const signedSet = new Set(contractRows.map((c) => c.bookingId));
  const paidSet = new Set(paymentRows.filter((p) => p.status === "paid").map((p) => p.bookingId));

  return visibleRows.map((row) => {
    const status = effectiveStatus(row.status, row.holdExpiresAt, now);
    const details = readDetails(row.details);
    return {
      id: row.id,
      reference: row.reference,
      artistId: row.artistId,
      artistName: row.artistName,
      clientName: row.clientName,
      locationCity: row.locationCity,
      eventDate: row.eventDate,
      status,
      expiresAt: status === "inquiry" || status === "held" || status === "contract_signed"
        ? row.holdExpiresAt?.toISOString() ?? null
        : null,
      whatsappClicked: Boolean(details.whatsappClickedAt),
      contractSigned: signedSet.has(row.id),
      avansPaid: paidSet.has(row.id),
      slots: slotRows.filter((s) => s.bookingId === row.id),
    };
  }).filter((row) => (!statusFilter ? true : row.status === statusFilter));
}

export async function loadDashboardBookingDetail(
  db: Reader,
  actor: Actor,
  bookingId: string,
  locale: Locale,
  now = Date.now(),
) {
  const [row] = await db.select({
    id: bookings.id,
    reference: bookings.reference,
    artistId: bookings.artistId,
    artistUserId: artists.userId,
    artistName: artists.displayName,
    artistSlug: artists.slug,
    clientName: bookings.clientName,
    clientEmail: bookings.clientEmail,
    clientPhone: bookings.clientPhone,
    clientLocale: bookings.clientLocale,
    eventTypeId: bookings.eventTypeId,
    eventDate: bookings.eventDate,
    locationCity: bookings.locationCity,
    locationVenue: bookings.locationVenue,
    status: bookings.status,
    source: bookings.source,
    details: bookings.details,
    avansAmountMinor: bookings.avansAmountMinor,
    feeMinor: bookings.feeMinor,
    currency: bookings.currency,
    inquirySentAt: bookings.inquirySentAt,
    artistConfirmedAt: bookings.artistConfirmedAt,
    artistDeclinedReason: bookings.artistDeclinedReason,
    holdId: holds.id,
    holdKind: holds.kind,
    holdExpiresAt: holds.expiresAt,
  }).from(bookings)
    .innerJoin(artists, eq(artists.id, bookings.artistId))
    .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
    .where(eq(bookings.id, bookingId));

  if (!row) return null;
  if (actor.role !== "admin" && row.artistUserId !== actor.id) return null;

  const [slots, eventTypeRows, contractRows, paymentRows, shareRows, auditRows] = await Promise.all([
    db.select({
      eventDate: bookingSlots.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
    }).from(bookingSlots).where(eq(bookingSlots.bookingId, row.id)).orderBy(asc(bookingSlots.eventDate)),
    row.eventTypeId
      ? db.select({ locale: eventTypeTranslations.locale, label: eventTypeTranslations.label })
        .from(eventTypeTranslations).where(eq(eventTypeTranslations.eventTypeId, row.eventTypeId))
      : Promise.resolve([]),
    db.select({
      id: contracts.id,
      locale: contracts.locale,
      fieldValues: contracts.fieldValues,
      sensitiveValues: contracts.sensitiveValues,
      pdfSha256: contracts.pdfSha256,
      signedAt: contracts.signedAt,
      emailedAt: contracts.emailedAt,
      purgedAt: contracts.purgedAt,
      templateKey: contractTemplates.key,
      templateVersion: contractTemplates.version,
    }).from(contracts)
      .innerJoin(contractTemplates, eq(contractTemplates.id, contracts.templateId))
      .where(eq(contracts.bookingId, row.id))
      .orderBy(desc(contracts.signedAt)),
    db.select({
      id: payments.id,
      kind: payments.kind,
      amountMinor: payments.amountMinor,
      currency: payments.currency,
      provider: payments.provider,
      providerRef: payments.providerRef,
      status: payments.status,
      paidAt: payments.paidAt,
    }).from(payments).where(eq(payments.bookingId, row.id)).orderBy(desc(payments.paidAt)),
    db.select({
      id: bookingShareTokens.id,
      scope: bookingShareTokens.scope,
      lastViewedAt: bookingShareTokens.lastViewedAt,
      expiresAt: bookingShareTokens.expiresAt,
    }).from(bookingShareTokens).where(and(
      eq(bookingShareTokens.bookingId, row.id),
      eq(bookingShareTokens.scope, "read"),
      isNull(bookingShareTokens.revokedAt),
    )),
    db.select({
      id: auditLog.id,
      at: auditLog.at,
      actorType: auditLog.actorType,
      action: auditLog.action,
      before: auditLog.before,
      after: auditLog.after,
    }).from(auditLog)
      .where(and(eq(auditLog.entityType, "booking"), eq(auditLog.entityId, row.id)))
      .orderBy(desc(auditLog.at)),
  ]);

  const status = effectiveStatus(row.status, row.holdExpiresAt, now);
  const details = readDetails(row.details);

  const decodedContracts = contractRows.map((c) => {
    let sensitive: Record<string, string> | null = null;
    if (c.sensitiveValues && !c.purgedAt) {
      try {
        sensitive = decryptSensitive(c.sensitiveValues);
      } catch {
        sensitive = null;
      }
    }
    return {
      id: c.id,
      locale: c.locale,
      templateKey: c.templateKey,
      templateVersion: c.templateVersion,
      fieldValues: (c.fieldValues && typeof c.fieldValues === "object" ? c.fieldValues : {}) as Record<string, string>,
      sensitiveValues: sensitive,
      pdfSha256: c.pdfSha256,
      signedAt: c.signedAt?.toISOString() ?? null,
      emailedAt: c.emailedAt?.toISOString() ?? null,
      downloadPath: signContractDownload(c.id, 300, now).path,
    };
  });

  return {
    id: row.id,
    reference: row.reference,
    artistId: row.artistId,
    artistName: row.artistName,
    artistSlug: row.artistSlug,
    clientName: row.clientName,
    clientEmail: row.clientEmail,
    clientPhone: row.clientPhone,
    clientLocale: row.clientLocale,
    eventType: preferred(eventTypeRows, locale)?.label ?? "",
    eventDate: row.eventDate,
    locationCity: row.locationCity,
    locationVenue: row.locationVenue,
    status,
    source: row.source,
    message: details.message ?? "",
    whatsappClickedAt: details.whatsappClickedAt ?? null,
    avansAmountMinor: row.avansAmountMinor,
    feeMinor: row.feeMinor,
    currency: row.currency,
    inquirySentAt: row.inquirySentAt?.toISOString() ?? null,
    artistConfirmedAt: row.artistConfirmedAt?.toISOString() ?? null,
    artistDeclinedReason: row.artistDeclinedReason,
    activeHold: row.holdId && (status === "inquiry" || status === "held" || status === "contract_signed")
      ? { kind: row.holdKind, expiresAt: row.holdExpiresAt?.toISOString() ?? null }
      : null,
    slots,
    contracts: decodedContracts,
    payments: paymentRows.map((p) => ({
      ...p,
      paidAt: p.paidAt?.toISOString() ?? null,
    })),
    shareTokenMeta: shareRows[0]
      ? {
        id: shareRows[0].id,
        lastViewedAt: shareRows[0].lastViewedAt?.toISOString() ?? null,
      }
      : null,
    audit: auditRows.map((a) => ({
      id: a.id,
      at: a.at.toISOString(),
      actorType: a.actorType,
      action: a.action,
      before: a.before,
      after: a.after,
    })),
  };
}
