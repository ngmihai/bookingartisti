import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { hashToken } from "../../src/server/booking/crypto";
import {
  loadArtistIcsFeed,
  revokeArtistIcsToken,
  rotateArtistIcsToken,
} from "../../src/server/booking/ics";
import { listEventTypes } from "../../src/server/booking/queries";
import { cancelBooking, createInquiry } from "../../src/server/booking/service";
import { connect } from "../../src/server/db";
import {
  artistGenres,
  artistLinks,
  artists,
  artistSettings,
  artistTranslations,
  auditLog,
  availabilityRules,
  bookingActionTokens,
  bookings,
  bookingShareTokens,
  bookingSlots,
  holds,
  notificationOutbox,
  users,
} from "../../src/server/db/schema";
import { importWordPressExport } from "../../src/server/migration/wordpress";

if (!process.env.DATABASE_URL || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Use a seeded development database.");
}

const db = connect();
afterAll(async () => {
  await db.$client.end();
});

const admin = { id: "00000000-0000-4000-8000-000000000001", role: "admin" } as const;
const orbitaActor = { id: "00000000-0000-4000-8000-000000000002", role: "artist" } as const;
const ecouArtistId = "00000000-0000-4000-8000-000000000012";
const ecouActor = { id: "00000000-0000-4000-8000-000000000003", role: "artist" } as const;

function futureSaturday(weeksAhead: number) {
  const today = Temporal.Now.plainDateISO("Europe/Bucharest");
  const daysToSat = (6 - today.dayOfWeek + 7) % 7;
  return today.add({ days: daysToSat + weeksAhead * 7 }).toString();
}

function bucharestMs(date: string, time: string) {
  return Temporal.PlainDate.from(date).toPlainDateTime(time).toZonedDateTime("Europe/Bucharest").epochMilliseconds;
}

test("outbound ICS feed: auth isolation, hashed token rotation/revocation, status mapping, SEQUENCE bumps and zero PII", async () => {
  const bookingIds: string[] = [];
  const types = await listEventTypes(db, "ro");
  const sat = futureSaturday(20);
  const t16 = bucharestMs(sat, "16:00");
  const t18 = bucharestMs(sat, "18:00");
  const t20 = bucharestMs(sat, "20:00");
  const t22 = bucharestMs(sat, "22:00");
  const secretName = "Secret Client Name 999";
  const secretEmail = "ics-secret-client@example.invalid";
  const secretPhone = "+40799888777";
  const secretVenue = "Vila Privata Confidentiala 42";

  try {
    // Another artist cannot rotate or revoke demo-ecou's ICS feed.
    expect(await rotateArtistIcsToken(db, orbitaActor, ecouArtistId)).toEqual({ ok: false, code: "forbidden" });
    expect(await revokeArtistIcsToken(db, orbitaActor, ecouArtistId)).toEqual({ ok: false, code: "forbidden" });

    // Create two bookings on demo-ecou: one stays inquiry (TENTATIVE), one gets cancelled (CANCELLED + SEQUENCE bumped).
    const inq1 = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t16, end: t18 }],
      clientName: secretName,
      clientEmail: secretEmail,
      clientPhone: secretPhone,
      eventTypeId: types[0].id,
      locationCity: "Sibiu",
      locationVenue: secretVenue,
      message: "Confidential private notes",
      locale: "ro",
    });
    const inq2 = await createInquiry(db, {
      artistSlug: "demo-ecou",
      slots: [{ eventDate: sat, start: t20, end: t22 }],
      clientName: secretName,
      clientEmail: secretEmail,
      clientPhone: secretPhone,
      eventTypeId: types[0].id,
      locationCity: "Brașov",
      locationVenue: secretVenue,
      message: "",
      locale: "ro",
    });
    expect(inq1.ok && inq2.ok).toBe(true);
    if (!inq1.ok || !inq2.ok) return;
    bookingIds.push(inq1.bookingId, inq2.bookingId);

    // Cancel booking 2 -> bumps audit count (SEQUENCE >= 1) and emits STATUS:CANCELLED.
    expect((await cancelBooking(db, inq2.bookingId, ecouActor, "Cancelled for ICS test")).ok).toBe(true);

    // Rotate ICS token -> stores only SHA-256 hash.
    const rotated1 = await rotateArtistIcsToken(db, ecouActor, ecouArtistId);
    expect(rotated1.ok).toBe(true);
    if (!rotated1.ok) return;
    const rawToken1 = rotated1.feedUrl.match(/\/api\/v1\/calendar\/([A-Za-z0-9_-]+)\/feed\.ics$/)?.[1] ?? "";
    expect(rawToken1.length).toBeGreaterThanOrEqual(32);

    const [settingsRow] = await db.select({ hash: artistSettings.icsTokenHash })
      .from(artistSettings).where(eq(artistSettings.artistId, ecouArtistId));
    expect(settingsRow.hash).toBe(hashToken(rawToken1));
    expect(settingsRow.hash).not.toBe(rawToken1);

    const feed = await loadArtistIcsFeed(db, rawToken1);
    expect(feed).not.toBeNull();
    expect(feed!.slug).toBe("demo-ecou");
    expect(feed!.body).toContain(inq1.reference);
    expect(feed!.body).toContain(inq2.reference);
    expect(feed!.body).toContain("STATUS:TENTATIVE");
    expect(feed!.body).toContain("STATUS:CANCELLED");
    expect(feed!.body).toContain("LOCATION:Sibiu");
    expect(feed!.body).toContain("LOCATION:Brașov");
    expect(feed!.body).toContain("SEQUENCE:1");

    // STRICT PII CHECK: zero personal details or venue in the ICS feed!
    expect(feed!.body).not.toContain(secretName);
    expect(feed!.body).not.toContain(secretEmail);
    expect(feed!.body).not.toContain(secretPhone);
    expect(feed!.body).not.toContain(secretVenue);
    expect(feed!.body).not.toContain("Confidential private notes");

    // Rotating invalidates the previous token immediately.
    const rotated2 = await rotateArtistIcsToken(db, admin, ecouArtistId);
    expect(rotated2.ok).toBe(true);
    if (!rotated2.ok) return;
    const rawToken2 = rotated2.feedUrl.match(/\/api\/v1\/calendar\/([A-Za-z0-9_-]+)\/feed\.ics$/)?.[1] ?? "";
    expect(await loadArtistIcsFeed(db, rawToken1)).toBeNull();
    expect(await loadArtistIcsFeed(db, rawToken2)).not.toBeNull();

    // Revoking clears hash and audit logs revocation.
    expect(await revokeArtistIcsToken(db, ecouActor, ecouArtistId)).toEqual({ ok: true });
    expect(await loadArtistIcsFeed(db, rawToken2)).toBeNull();
    const [revokedAudit] = await db.select().from(auditLog)
      .where(and(eq(auditLog.entityId, ecouArtistId), eq(auditLog.action, "artist.ics_token_revoked")));
    expect(revokedAudit).toBeTruthy();
  } finally {
    await db.update(artistSettings).set({ icsTokenHash: null }).where(eq(artistSettings.artistId, ecouArtistId));
    if (bookingIds.length) {
      const patterns = bookingIds.map((id) => sql`${notificationOutbox.dedupeKey} LIKE ${`%${id}%`}`);
      await db.delete(notificationOutbox).where(or(...patterns));
      await db.delete(bookingActionTokens).where(inArray(bookingActionTokens.bookingId, bookingIds));
      await db.delete(bookingShareTokens).where(inArray(bookingShareTokens.bookingId, bookingIds));
      await db.delete(holds).where(inArray(holds.bookingId, bookingIds));
      await db.delete(bookingSlots).where(inArray(bookingSlots.bookingId, bookingIds));
      await db.delete(bookings).where(inArray(bookings.id, bookingIds));
    }
  }
});

test("WordPress data migration: dry-run, idempotent re-run, and exclusion-constraint overlap reporting", async () => {
  const runId = randomUUID().slice(0, 8);
  const slug = `wp-import-${runId}`;
  const email = `${slug}@example.invalid`;
  const sat = futureSaturday(22);

  const payload = {
    artists: [{
      email,
      slug,
      displayName: `Imported ${runId}`,
      baseCity: "Timișoara",
      whatsappPhone: "+40711000111",
      isPublic: false,
      bioRo: "Bio RO",
      bioEn: "Bio EN",
      genres: ["jazz"],
      links: [{ kind: "website" as const, url: "https://example.invalid" }],
      weeklyRules: [{ weekday: 6, isAvailable: true, windowStart: "16:00", windowEnd: "23:00" }],
    }],
    bookings: [
      {
        reference: `WP-${runId}-1`,
        artistSlug: slug,
        eventDate: sat,
        startTime: "18:00",
        endTime: "21:00",
        locationCity: "Timișoara",
        eventTypeKey: "wedding",
        clientName: "WP Client 1",
        clientEmail: `wp1-${runId}@example.invalid`,
        clientPhone: "+40711000222",
        clientLocale: "ro" as const,
        status: "confirmed" as const,
      },
      {
        // Deliberately overlaps WP-*-1 (20:00–22:00 overlaps 18:00–21:00) -> caught by 23P01!
        reference: `WP-${runId}-OVERLAP`,
        artistSlug: slug,
        eventDate: sat,
        startTime: "20:00",
        endTime: "22:00",
        locationCity: "Arad",
        eventTypeKey: "concert",
        clientName: "WP Client 2",
        clientEmail: `wp2-${runId}@example.invalid`,
        clientPhone: "+40711000333",
        clientLocale: "ro" as const,
        status: "confirmed" as const,
      },
    ],
  };

  try {
    // 1. Dry-run writes nothing to DB.
    const dry = await importWordPressExport(db, payload, { adminId: admin.id, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.artistsCreated).toBe(1);
    const [noneYet] = await db.select({ id: artists.id }).from(artists).where(eq(artists.slug, slug));
    expect(noneYet).toBeUndefined();

    // 2. Real import succeeds for valid booking and reports overlap without failing batch.
    const first = await importWordPressExport(db, payload, { adminId: admin.id, dryRun: false });
    expect(first).toMatchObject({
      dryRun: false,
      artistsCreated: 1,
      artistsUpdated: 0,
      bookingsImported: 1,
      bookingsSkippedExisting: 0,
      bookingOverlaps: [`WP-${runId}-OVERLAP`],
    });

    // 3. Re-running is idempotent.
    const second = await importWordPressExport(db, payload, { adminId: admin.id, dryRun: false });
    expect(second).toMatchObject({
      artistsCreated: 0,
      artistsUpdated: 1,
      bookingsImported: 0,
      bookingsSkippedExisting: 1,
      bookingOverlaps: [`WP-${runId}-OVERLAP`],
    });
  } finally {
    const [importedArtist] = await db.select({ id: artists.id, userId: artists.userId })
      .from(artists).where(eq(artists.slug, slug));
    if (importedArtist) {
      const bRows = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.artistId, importedArtist.id));
      if (bRows.length) {
        const bIds = bRows.map((b) => b.id);
        await db.delete(bookingSlots).where(inArray(bookingSlots.bookingId, bIds));
        await db.delete(bookings).where(inArray(bookings.id, bIds));
      }
      await db.delete(availabilityRules).where(eq(availabilityRules.artistId, importedArtist.id));
      await db.delete(artistLinks).where(eq(artistLinks.artistId, importedArtist.id));
      await db.delete(artistGenres).where(eq(artistGenres.artistId, importedArtist.id));
      await db.delete(artistTranslations).where(eq(artistTranslations.artistId, importedArtist.id));
      await db.delete(artistSettings).where(eq(artistSettings.artistId, importedArtist.id));
      await db.delete(artists).where(eq(artists.id, importedArtist.id));
      await db.delete(users).where(eq(users.id, importedArtist.userId));
    }
  }
});
