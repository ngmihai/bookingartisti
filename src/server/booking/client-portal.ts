import { deliveryToken } from "./crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import {
  artists,
  artistSettings,
  bookings,
  bookingShareTokens,
  bookingSlots,
  clientPortalTokens,
  contracts,
  eventTypeTranslations,
  holds,
  waitlistEntries,
} from "../db/schema";
import { generateToken, hashToken, signContractDownload } from "./crypto";
import { type DbOrTx, preferredLabel, type RequestContext } from "./helpers";
import { dispatchOutbox, queueNotification } from "./notifications";
import { contractSignUrl, myBookingsUrl } from "./urls";
import { withdrawWaitlistEntry } from "./waitlist";
import { buildInquiryWhatsAppMessage, buildWhatsAppUrl } from "./whatsapp";

const portalTokenMinutes = 15;
const rateLimitSeconds = 60;

export async function requestClientPortalLink(
  db: DbOrTx,
  normalizedEmail: string,
  locale: Locale,
  ctx: RequestContext = {},
): Promise<{ ok: true }> {
  const now = ctx.now ?? Date.now();
  const nowDate = new Date(now);
  const cutoff = new Date(now - rateLimitSeconds * 1000);
  const outboxIds: string[] = [];

  await db.transaction(async (tx) => {
    const [recent] = await tx.select({ id: clientPortalTokens.id }).from(clientPortalTokens)
      .where(and(
        sql`lower(${clientPortalTokens.email}) = lower(${normalizedEmail})`,
        gte(clientPortalTokens.createdAt, cutoff),
      ))
      .limit(1);
    if (recent) return;

    const [[hasBooking], [hasWaitlist]] = await Promise.all([
      tx.select({ id: bookings.id }).from(bookings)
        .where(and(
          sql`lower(${bookings.clientEmail}) = lower(${normalizedEmail})`,
          ne(bookings.status, "draft"),
        ))
        .limit(1),
      tx.select({ id: waitlistEntries.id }).from(waitlistEntries)
        .where(sql`lower(${waitlistEntries.clientEmail}) = lower(${normalizedEmail})`)
        .limit(1),
    ]);
    // Zero email enumeration: silently skip emailing if no records exist.
    if (!hasBooking && !hasWaitlist) return;

    const tok = deliveryToken();
    const expiresAt = new Date(now + portalTokenMinutes * 60_000);
    await tx.insert(clientPortalTokens).values({
      email: normalizedEmail,
      tokenHash: tok.hash,
      expiresAt,
      createdAt: nowDate,
    });

    const portalUrl = myBookingsUrl(locale, "MAIL_TOKEN");
    const mailId = await queueNotification(tx, {
      kind: "client_portal_link",
      to: normalizedEmail,
      locale,
      dedupeKey: `client-portal:${tok.hash.slice(0, 16)}`,
      payload: locale === "en" ? {
        subject: "Your BookingArtisti reservations link",
        heading: "Access your reservations",
        paragraphs: [
          `Use the private link below to check your inquiries, sign contracts, download PDFs, or manage your waiting list entries.`,
          `This link expires in ${portalTokenMinutes} minutes. If you did not request it, you can safely ignore this message.`,
        ],
        links: [{ label: "Open My bookings", url: portalUrl, nonce: tok.nonce }],
      } : {
        subject: "Linkul tău pentru Rezervările mele — BookingArtisti",
        heading: "Accesează rezervările tale",
        paragraphs: [
          `Folosește linkul privat de mai jos pentru a verifica statusul solicitărilor, a semna contractul, a descărca PDF-ul sau a gestiona lista de așteptare.`,
          `Linkul expiră în ${portalTokenMinutes} minute. Dacă nu ai solicitat acest mesaj, îl poți ignora.`,
        ],
        links: [{ label: "Deschide Rezervările mele", url: portalUrl, nonce: tok.nonce }],
      },
    });
    if (mailId) outboxIds.push(mailId);
  });

  if (outboxIds.length) {
    await dispatchOutbox(db, outboxIds);
  }
  return { ok: true };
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

export async function loadClientPortal(
  db: Pick<DbOrTx, "select">,
  rawToken: string,
  locale: Locale,
  now = Date.now(),
) {
  if (!rawToken || rawToken.length > 128) return null;
  const hash = hashToken(rawToken);
  const [tok] = await db.select().from(clientPortalTokens).where(eq(clientPortalTokens.tokenHash, hash));
  if (!tok || tok.expiresAt.getTime() <= now) return null;

  const [bookingRows, waitlistRows] = await Promise.all([
    db.select({
      id: bookings.id,
      reference: bookings.reference,
      artistName: artists.displayName,
      artistSlug: artists.slug,
      whatsappPhone: artists.whatsappPhone,
      notifyWhatsapp: artistSettings.notifyWhatsapp,
      eventTypeId: bookings.eventTypeId,
      locationCity: bookings.locationCity,
      status: bookings.status,
      declinedReason: bookings.artistDeclinedReason,
      inquirySentAt: bookings.inquirySentAt,
      holdExpiresAt: holds.expiresAt,
      waitlistOfferStatus: waitlistEntries.status,
    }).from(bookings)
      .innerJoin(artists, eq(artists.id, bookings.artistId))
      .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
      .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .leftJoin(waitlistEntries, eq(waitlistEntries.offerBookingId, bookings.id))
      .where(and(
        sql`lower(${bookings.clientEmail}) = lower(${tok.email})`,
        ne(bookings.status, "draft"),
      ))
      .orderBy(desc(bookings.inquirySentAt), asc(bookings.eventDate)),
    db.select({
      id: waitlistEntries.id,
      artistId: waitlistEntries.artistId,
      artistName: artists.displayName,
      artistSlug: artists.slug,
      eventDate: waitlistEntries.eventDate,
      start: sql<number>`floor(extract(epoch from lower(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      end: sql<number>`ceil(extract(epoch from upper(${waitlistEntries.requestedRange})) * 1000)`.mapWith(Number),
      status: waitlistEntries.status,
      createdAt: waitlistEntries.createdAt,
      claimExpiresAt: waitlistEntries.claimExpiresAt,
      emailVerifiedAt: waitlistEntries.emailVerifiedAt,
    }).from(waitlistEntries)
      .innerJoin(artists, eq(artists.id, waitlistEntries.artistId))
      .where(sql`lower(${waitlistEntries.clientEmail}) = lower(${tok.email})`)
      .orderBy(desc(waitlistEntries.createdAt)),
  ]);

  const visibleBookings = bookingRows.filter(
    (r) => !r.waitlistOfferStatus || r.waitlistOfferStatus === "claimed",
  );
  const bookingIds = visibleBookings.map((r) => r.id);
  const eventTypeIds = [...new Set(visibleBookings.map((r) => r.eventTypeId).filter((v): v is string => Boolean(v)))];

  const [slotRows, contractRows, eventTypeLabels] = await Promise.all([
    bookingIds.length
      ? db.select({
        bookingId: bookingSlots.bookingId,
        eventDate: bookingSlots.eventDate,
        start: sql<number>`floor(extract(epoch from lower(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
        end: sql<number>`ceil(extract(epoch from upper(${bookingSlots.eventRange})) * 1000)`.mapWith(Number),
      }).from(bookingSlots).where(inArray(bookingSlots.bookingId, bookingIds)).orderBy(asc(bookingSlots.eventDate))
      : Promise.resolve([]),
    bookingIds.length
      ? db.select({
        id: contracts.id,
        bookingId: contracts.bookingId,
        signedAt: contracts.signedAt,
      }).from(contracts).where(inArray(contracts.bookingId, bookingIds)).orderBy(desc(contracts.signedAt))
      : Promise.resolve([]),
    eventTypeIds.length
      ? db.select({
        eventTypeId: eventTypeTranslations.eventTypeId,
        locale: eventTypeTranslations.locale,
        label: eventTypeTranslations.label,
      }).from(eventTypeTranslations).where(inArray(eventTypeTranslations.eventTypeId, eventTypeIds))
      : Promise.resolve([]),
  ]);

  const items = visibleBookings.map((row) => {
    const status = effectiveStatus(row.status, row.holdExpiresAt, now);
    const slots = slotRows.filter((s) => s.bookingId === row.id);
    const eventType = row.eventTypeId
      ? preferredLabel(eventTypeLabels.filter((e) => e.eventTypeId === row.eventTypeId), locale)?.label ?? ""
      : "";
    const latestContract = contractRows.find((c) => c.bookingId === row.id);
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
          shareUrl: "",
        }),
      )
      : null;

    return {
      id: row.id,
      reference: row.reference,
      artistName: row.artistName,
      artistSlug: row.artistSlug,
      eventType,
      locationCity: row.locationCity,
      status,
      slots,
      expiresAt: status === "inquiry" || status === "held" || status === "contract_signed"
        ? row.holdExpiresAt?.toISOString() ?? null
        : null,
      declinedReason: status === "declined" ? row.declinedReason : null,
      canSignContract: status === "held",
      contractDownloadPath: latestContract ? signContractDownload(latestContract.id, 300, now).path : null,
      whatsappUrl,
    };
  });

  const waitlist = await Promise.all(waitlistRows.map(async (entry) => {
    let aheadCount: number | null = null;
    if (entry.status === "waiting" && entry.emailVerifiedAt) {
      const [{ count }] = await db.select({
        count: sql<number>`count(*)::int`,
      }).from(waitlistEntries).where(and(
        eq(waitlistEntries.artistId, entry.artistId),
        eq(waitlistEntries.eventDate, entry.eventDate),
        inArray(waitlistEntries.status, ["waiting", "offered"]),
        isNotNull(waitlistEntries.emailVerifiedAt),
        lt(waitlistEntries.createdAt, entry.createdAt),
      ));
      aheadCount = count;
    }
    return {
      id: entry.id,
      artistName: entry.artistName,
      artistSlug: entry.artistSlug,
      eventDate: entry.eventDate,
      start: entry.start,
      end: entry.end,
      status: entry.status,
      verified: Boolean(entry.emailVerifiedAt),
      aheadCount,
      claimExpiresAt: entry.status === "offered" ? entry.claimExpiresAt?.toISOString() ?? null : null,
    };
  }));

  return {
    email: tok.email,
    bookings: items,
    waitlist,
  };
}

export async function issueContractLinkFromPortal(
  db: DbOrTx,
  rawPortalToken: string,
  bookingId: string,
  now = Date.now(),
): Promise<{ ok: true; contractUrl: string } | { ok: false; code: "forbidden" | "invalid_state" }> {
  if (!rawPortalToken || rawPortalToken.length > 128) return { ok: false, code: "forbidden" };
  const hash = hashToken(rawPortalToken);
  const [tok] = await db.select().from(clientPortalTokens).where(eq(clientPortalTokens.tokenHash, hash));
  if (!tok || tok.expiresAt.getTime() <= now) return { ok: false, code: "forbidden" };

  return db.transaction(async (tx) => {
    const [row] = await tx.select({
      id: bookings.id,
      clientEmail: bookings.clientEmail,
      clientLocale: bookings.clientLocale,
      status: bookings.status,
      holdExpiresAt: holds.expiresAt,
    }).from(bookings)
      .leftJoin(holds, and(eq(holds.bookingId, bookings.id), isNull(holds.releasedAt)))
      .where(eq(bookings.id, bookingId));

    if (!row || row.clientEmail.toLowerCase() !== tok.email.toLowerCase()) {
      return { ok: false as const, code: "forbidden" as const };
    }
    if (row.status !== "held" || !row.holdExpiresAt || row.holdExpiresAt.getTime() <= now) {
      return { ok: false as const, code: "invalid_state" as const };
    }

    const contractTok = generateToken();
    await tx.insert(bookingShareTokens).values({
      bookingId: row.id,
      tokenHash: contractTok.hash,
      scope: "contract",
      expiresAt: row.holdExpiresAt,
    });
    return { ok: true as const, contractUrl: contractSignUrl(row.clientLocale, contractTok.raw) };
  });
}

export async function withdrawWaitlistFromPortal(
  db: DbOrTx,
  rawPortalToken: string,
  entryId: string,
  ctx: RequestContext = {},
) {
  if (!rawPortalToken || rawPortalToken.length > 128) return { ok: false as const, code: "forbidden" as const };
  const now = ctx.now ?? Date.now();
  const [tok] = await db.select().from(clientPortalTokens)
    .where(eq(clientPortalTokens.tokenHash, hashToken(rawPortalToken)));
  if (!tok || tok.expiresAt.getTime() <= now) return { ok: false as const, code: "forbidden" as const };
  return withdrawWaitlistEntry(db, { entryId, clientEmail: tok.email }, ctx);
}
