import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { loadLegacyRedirects, redirectListSchema } from "../../src/redirects";
import {
  escapeIcsText,
  foldIcsLine,
  formatIcsUtc,
  renderArtistIcsCalendar,
} from "../../src/server/booking/ics";
import { resolveBucharestSlotRange, wpExportSchema } from "../../src/server/migration/wordpress";
import { checkRateLimit, resetRateLimitStore } from "../../src/server/rate-limit";

describe("RFC 5545 outbound ICS formatter", () => {
  test("escapes reserved characters and folds multi-byte Romanian UTF-8 safely within 75 octets", () => {
    expect(escapeIcsText("Nuntă; Brașov, Iași\\2027\nLinia 2"))
      .toBe("Nuntă\\; Brașov\\, Iași\\\\2027\\nLinia 2");

    const longDiacritics = `SUMMARY:${"Ștefan și Țăndărică — Concert în Brașov, Iași și Cluj-Napoca ".repeat(3)}`;
    const folded = foldIcsLine(longDiacritics);
    const segments = folded.split("\r\n");
    expect(segments.length).toBeGreaterThan(1);
    for (const seg of segments) {
      expect(Buffer.byteLength(seg, "utf8")).toBeLessThanOrEqual(75);
      // Never produce replacement characters from broken UTF-8 code points.
      expect(seg).not.toContain("\uFFFD");
    }
    const unfolded = segments.map((s, idx) => (idx === 0 ? s : s.slice(1))).join("");
    expect(unfolded).toBe(longDiacritics);
  });

  test("renders valid VCALENDAR with stable UID, SEQUENCE, STATUS and zero PII", () => {
    expect(formatIcsUtc(Date.UTC(2027, 4, 15, 16, 30, 0))).toBe("20270515T163000Z");

    const ics = renderArtistIcsCalendar({
      displayName: "Ecou Demo",
      locale: "ro",
      generatedAtMs: Date.UTC(2027, 4, 1, 10, 0, 0),
      events: [
        {
          slotId: "11111111-1111-4111-8111-111111111111",
          bookingId: "22222222-2222-4222-8222-222222222222",
          reference: "BA-TEST0001",
          eventType: "Nuntă",
          city: "Brașov",
          startMs: Date.UTC(2027, 4, 15, 16, 0, 0),
          endMs: Date.UTC(2027, 4, 15, 20, 0, 0),
          status: "CONFIRMED",
          sequence: 3,
          dashboardUrl: "http://localhost:3000/dashboard/rezervari/22222222-2222-4222-8222-222222222222",
        },
        {
          slotId: "33333333-3333-4333-8333-333333333333",
          bookingId: "44444444-4444-4444-8444-444444444444",
          reference: "BA-TEST0002",
          eventType: "Concert",
          city: "Iași",
          startMs: Date.UTC(2027, 4, 22, 15, 0, 0),
          endMs: Date.UTC(2027, 4, 22, 18, 0, 0),
          status: "TENTATIVE",
          sequence: 0,
          dashboardUrl: "http://localhost:3000/dashboard/rezervari/44444444-4444-4444-8444-444444444444",
        },
        {
          slotId: "55555555-5555-4555-8555-555555555555",
          bookingId: "66666666-6666-4666-8666-666666666666",
          reference: "BA-TEST0003",
          eventType: "Festival",
          city: "Cluj-Napoca",
          startMs: Date.UTC(2027, 4, 29, 15, 0, 0),
          endMs: Date.UTC(2027, 4, 29, 18, 0, 0),
          status: "CANCELLED",
          sequence: 2,
          dashboardUrl: "http://localhost:3000/dashboard/rezervari/66666666-6666-4666-8666-666666666666",
        },
      ],
    });

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("END:VCALENDAR\r\n");
    expect(ics).toContain("UID:slot-11111111-1111-4111-8111-111111111111@bookingartisti.com\r\n");
    expect(ics).toContain("SEQUENCE:3\r\n");
    expect(ics).toContain("STATUS:CONFIRMED\r\n");
    expect(ics).toContain("STATUS:TENTATIVE\r\n");
    expect(ics).toContain("STATUS:CANCELLED\r\n");
    expect(ics).toContain("TRANSP:TRANSPARENT\r\n");
    expect(ics).toContain("LOCATION:Brașov\r\n");
  });
});

describe("legacy redirect map validation", () => {
  test("loads config/redirects.json and blocks open redirects or self loops", () => {
    const rules = loadLegacyRedirects();
    expect(rules.length).toBeGreaterThanOrEqual(2);
    expect(rules[0]).toMatchObject({ source: "/artist/:slug", destination: "/artisti/:slug", permanent: true });

    expect(redirectListSchema.safeParse([
      { source: "/old", destination: "https://evil.example", permanent: true },
    ]).success).toBe(false);
    expect(redirectListSchema.safeParse([
      { source: "/old", destination: "//evil.example", permanent: true },
    ]).success).toBe(false);
    expect(redirectListSchema.safeParse([
      { source: "/same", destination: "/same", permanent: true },
    ]).success).toBe(false);
  });
});

describe("WordPress migration schema and Bucharest DST ranges", () => {
  test("validates sample export file and computes overnight & DST intervals", () => {
    const samplePath = path.join(process.cwd(), "docs", "wordpress-export.example.json");
    const parsed = wpExportSchema.parse(JSON.parse(readFileSync(samplePath, "utf8")));
    expect(parsed.artists).toHaveLength(1);
    expect(parsed.bookings).toHaveLength(1);

    // Overnight event crossing midnight: 20:00 -> 01:00 = 5h.
    const overnight = resolveBucharestSlotRange("2027-07-10", "20:00", "01:00");
    expect(overnight.end - overnight.start).toBe(5 * 3_600_000);

    // Spring DST night (27 Mar 2027 23:00 EET -> 28 Mar 2027 04:00 EEST = 4 real hours).
    const springDst = resolveBucharestSlotRange("2027-03-27", "23:00", "04:00");
    expect(springDst.end - springDst.start).toBe(4 * 3_600_000);

    // Autumn DST night (30 Oct 2027 23:00 EEST -> 31 Oct 2027 04:00 EET = 6 real hours).
    const autumnDst = resolveBucharestSlotRange("2027-10-30", "23:00", "04:00");
    expect(autumnDst.end - autumnDst.start).toBe(6 * 3_600_000);
  });
});

describe("sliding-window rate limiter", () => {
  test("enforces limit within window and resets once timestamps age out", () => {
    resetRateLimitStore();
    const t0 = 1_700_000_000_000;
    expect(checkRateLimit("ip:1", { limit: 2, windowMs: 60_000, now: t0 })).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit("ip:1", { limit: 2, windowMs: 60_000, now: t0 + 1000 })).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = checkRateLimit("ip:1", { limit: 2, windowMs: 60_000, now: t0 + 2000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(58);

    // Different key unaffected.
    expect(checkRateLimit("ip:2", { limit: 2, windowMs: 60_000, now: t0 + 2000 }).allowed).toBe(true);

    // After window elapses, allowed again.
    expect(checkRateLimit("ip:1", { limit: 2, windowMs: 60_000, now: t0 + 61_000 }).allowed).toBe(true);
    resetRateLimitStore();
  });
});
