import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, test } from "vitest";
import { profileSchema } from "../../src/artist-schema";
import {
  clientLookupSchema,
  waitlistClaimSchema,
  waitlistJoinSchema,
  waitlistOverrideSchema,
} from "../../src/booking-schema";
import { dayAvailability, resolveSchedule } from "../../src/server/booking/availability";
import { verifyCronSecret } from "../../src/server/booking/cron-auth";
import {
  myBookingsUrl,
  waitlistClaimUrl,
  waitlistVerifyUrl,
  waitlistWithdrawUrl,
} from "../../src/server/booking/urls";

const at = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds;

describe("cron secret authorization", () => {
  test("verifies exact Bearer token timing-safely and rejects missing/wrong secrets", () => {
    const prev = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect(verifyCronSecret("Bearer anything")).toBe(false);

      process.env.CRON_SECRET = "super-secret-cron-token-123";
      expect(verifyCronSecret(null)).toBe(false);
      expect(verifyCronSecret("")).toBe(false);
      expect(verifyCronSecret("super-secret-cron-token-123")).toBe(false);
      expect(verifyCronSecret("Bearer super-secret-cron-token-124")).toBe(false);
      expect(verifyCronSecret("Bearer short")).toBe(false);
      expect(verifyCronSecret("Bearer super-secret-cron-token-123")).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prev;
    }
  });
});

describe("dayAvailability waitlist_offer soft blocks", () => {
  const date = "2027-06-12"; // Saturday
  const now = at("2027-06-10T10:00:00Z");
  const schedule = resolveSchedule(date, now, {
    global: { dayCutoff: "04:00", minGigMinutes: 60, slotStepMinutes: 30 },
    weekly: [{ weekday: 6, isAvailable: true, windowStart: "16:00", windowEnd: "23:00" }],
  });
  const fullRange = {
    start: Temporal.PlainDate.from(date).toPlainDateTime("16:00").toZonedDateTime("Europe/Bucharest").epochMilliseconds,
    end: Temporal.PlainDate.from(date).toPlainDateTime("23:00").toZonedDateTime("Europe/Bucharest").epochMilliseconds,
  };

  test("unexpired draft waitlist_offer blocks the day as pending", () => {
    const res = dayAvailability(schedule, [{
      status: "draft",
      isWaitlistOffer: true,
      eventRange: fullRange,
      blockedRange: fullRange,
      city: "",
      expiresAt: now + 3_600_000,
    }]);
    expect(res.status).toBe("pending");
    expect(res.free).toHaveLength(0);
  });

  test("expired waitlist_offer or plain non-offer draft does not block availability", () => {
    const expired = dayAvailability(schedule, [{
      status: "draft",
      isWaitlistOffer: true,
      eventRange: fullRange,
      blockedRange: fullRange,
      city: "",
      expiresAt: now - 1000,
    }]);
    expect(expired.status).toBe("available");

    const plainDraft = dayAvailability(schedule, [{
      status: "draft",
      isWaitlistOffer: false,
      eventRange: fullRange,
      blockedRange: fullRange,
      city: "",
      expiresAt: now + 3_600_000,
    }]);
    expect(plainDraft.status).toBe("available");
  });
});

describe("Pre-M6 & M6 schemas and URL builders", () => {
  test("validates waitlist, override, client lookup and artist notification schemas", () => {
    expect(waitlistJoinSchema.safeParse({
      artistSlug: "demo-orbita",
      slot: { eventDate: "2027-06-12", start: 1000, end: 2000 },
      clientName: "Maria Ionescu",
      clientEmail: "MARIA@Example.com",
      clientPhone: "+40722111222",
      locale: "ro",
    }).success).toBe(true);

    expect(waitlistClaimSchema.safeParse({
      eventTypeId: "00000000-0000-4000-8000-000000000001",
      locationCity: "Cluj-Napoca",
    }).success).toBe(true);

    expect(waitlistOverrideSchema.safeParse({ reason: "VIP priority" }).success).toBe(true);
    expect(waitlistOverrideSchema.safeParse({ reason: "no" }).success).toBe(false);
    expect(clientLookupSchema.safeParse({ email: "Test@Example.com" }).success).toBe(true);

    const parsedProfile = profileSchema.parse({
      displayName: "Demo",
      notifyEmail: "0",
      notifyWhatsapp: "0",
      waitlistEnabled: "0",
    });
    expect(parsedProfile.notifyEmail).toBe(false);
    expect(parsedProfile.notifyWhatsapp).toBe(false);
    expect(parsedProfile.waitlistEnabled).toBe(false);
  });

  test("localized hash-fragment URL builders keep tokens in #fragment", () => {
    expect(myBookingsUrl("ro", "tok123")).toMatch(/\/rezervarile-mele#tok123$/);
    expect(myBookingsUrl("en", "tok123")).toMatch(/\/en\/my-bookings#tok123$/);
    expect(waitlistVerifyUrl("ro", "v1")).toMatch(/\/lista-asteptare\/confirma#v1$/);
    expect(waitlistVerifyUrl("en", "v1")).toMatch(/\/en\/waitlist\/verify#v1$/);
    expect(waitlistClaimUrl("ro", "c1")).toMatch(/\/lista-asteptare\/revendica#c1$/);
    expect(waitlistClaimUrl("en", "c1")).toMatch(/\/en\/waitlist\/claim#c1$/);
    expect(waitlistWithdrawUrl("ro", "w1")).toMatch(/\/lista-asteptare\/retragere#w1$/);
    expect(waitlistWithdrawUrl("en", "w1")).toMatch(/\/en\/waitlist\/withdraw#w1$/);
  });
});
