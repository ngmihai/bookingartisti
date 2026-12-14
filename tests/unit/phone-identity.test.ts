import { afterEach, describe, expect, test } from "vitest";
import { profileSchema } from "../../src/artist-schema";
import { inquirySchema, waitlistJoinSchema } from "../../src/booking-schema";
import {
  DEFAULT_PHONE_COUNTRY,
  normalizePhoneToE164,
  PHONE_COUNTRIES,
  splitPhoneForInput,
} from "../../src/phone";
import { normalizeEmailForMatch, normalizePhoneForMatch } from "../../src/server/booking/identity";
import { verifyTurnstile } from "../../src/server/booking/turnstile";

describe("international phone normalization & country selector", () => {
  test("defaults to Romania (+40) first and includes all European countries", () => {
    expect(DEFAULT_PHONE_COUNTRY).toBe("RO");
    expect(PHONE_COUNTRIES[0]?.iso).toBe("RO");
    expect(PHONE_COUNTRIES[0]?.dialCode).toBe("+40");

    const isos = PHONE_COUNTRIES.map((c) => c.iso);
    expect(new Set(isos).size).toBe(isos.length);

    const europeanIsos = [
      "RO", "AL", "AD", "AT", "BY", "BE", "BA", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR",
      "DE", "GR", "HU", "IS", "IE", "IT", "XK", "LV", "LI", "LT", "LU", "MT", "MD", "MC", "ME",
      "NL", "MK", "NO", "PL", "PT", "SM", "RS", "SK", "SI", "ES", "SE", "CH", "TR", "UA", "GB", "VA",
    ];
    for (const iso of europeanIsos) {
      expect(isos).toContain(iso);
    }
  });

  test("normalizes Romanian and international formats to canonical E.164", () => {
    expect(normalizePhoneToE164("0745 123 456", "RO")).toBe("+40745123456");
    expect(normalizePhoneToE164("745123456", "RO")).toBe("+40745123456");
    expect(normalizePhoneToE164("+40 745 123 456")).toBe("+40745123456");
    expect(normalizePhoneToE164("+40 0745 123 456")).toBe("+40745123456");
    expect(normalizePhoneToE164("0040 745 123 456")).toBe("+40745123456");
    expect(normalizePhoneToE164("07700 900123", "GB")).toBe("+447700900123");
    expect(normalizePhoneToE164("333 123 4567", "IT")).toBe("+393331234567");
    expect(normalizePhoneToE164("+1 (201) 555-0123")).toBe("+12015550123");
    expect(normalizePhoneToE164("69 123 456", "MD")).toBe("+37369123456");
    expect(normalizePhoneForMatch("0722 111 222")).toBe("+40722111222");
  });

  test("splits full E.164 or 00-prefixed numbers using longest dial code match", () => {
    expect(splitPhoneForInput("+40745123456")).toEqual({ iso: "RO", national: "745123456" });
    expect(splitPhoneForInput("0037369123456")).toEqual({ iso: "MD", national: "69123456" });
    expect(splitPhoneForInput("+353 085 123 4567")).toEqual({ iso: "IE", national: "851234567" });
    expect(splitPhoneForInput("+358 41 2345678")).toEqual({ iso: "FI", national: "412345678" });
    expect(splitPhoneForInput("+386 31 234 567")).toEqual({ iso: "SI", national: "31234567" });
    expect(splitPhoneForInput("+372 5123 4567")).toEqual({ iso: "EE", national: "51234567" });
    expect(splitPhoneForInput("+356 9696 1234")).toEqual({ iso: "MT", national: "96961234" });
    expect(splitPhoneForInput("+383 43 201 234")).toEqual({ iso: "XK", national: "43201234" });
    expect(splitPhoneForInput("+81312345678")).toEqual({ iso: "OTHER", national: "+81312345678" });
    expect(splitPhoneForInput("0745123456")).toEqual({ iso: "RO", national: "0745123456" });
  });
});

describe("canonical email matching", () => {
  test("strips +aliases and normalizes Gmail dots and googlemail.com", () => {
    expect(normalizeEmailForMatch(" Mihai.Neamt+booking@gmail.com ")).toBe("mihaineamt@gmail.com");
    expect(normalizeEmailForMatch("m.i.h.a.i+2@googlemail.com")).toBe("mihai@gmail.com");
    expect(normalizeEmailForMatch("Alice.Popescu+wl@agency.ro")).toBe("alice.popescu@agency.ro");
  });
});

describe("schemas, honeypot and Turnstile policy", () => {
  const prevEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  test("accepts international phone numbers and optional honeypot field", () => {
    expect(waitlistJoinSchema.safeParse({
      artistSlug: "demo-ecou",
      slot: { eventDate: "2027-08-14", start: 1000, end: 2000 },
      clientName: "Ana Ionescu",
      clientEmail: "ana@example.com",
      clientPhone: "+447700900123",
      locale: "ro",
      website: "https://spam.example",
    }).success).toBe(true);

    expect(inquirySchema.safeParse({
      artistSlug: "demo-ecou",
      slots: [{ eventDate: "2027-08-14", start: 1000, end: 2000 }],
      clientName: "Ana Ionescu",
      clientEmail: "ana@example.com",
      clientPhone: "+441234567",
      eventTypeId: "00000000-0000-4000-8000-000000000001",
      locationCity: "Cluj-Napoca",
      locale: "en",
    }).success).toBe(true);

    expect(profileSchema.safeParse({
      displayName: "Demo",
      whatsappPhone: "+447700900123",
    }).success).toBe(true);
  });

  test("fails closed in non-demo production when TURNSTILE_SECRET_KEY is missing", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.ALLOW_DEMO_DATA;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.BETTER_AUTH_URL = "https://bookingartisti.com";

    await expect(verifyTurnstile(undefined, "203.0.113.10")).resolves.toBe(false);
  });

  test("allows test/local demo when Turnstile secret is unset", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    await expect(verifyTurnstile(undefined, "127.0.0.1")).resolves.toBe(true);
  });
});
