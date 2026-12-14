import { describe, expect, test } from "vitest";
import { buildContractFormSchema, parseFieldSchema } from "../../src/booking-schema";
import {
  decryptSensitive,
  encryptSensitive,
  generateBookingReference,
  generateToken,
  hashToken,
  signContractDownload,
  verifyContractDownload,
} from "../../src/server/booking/crypto";
import { interpolateContract, renderContractPdf } from "../../src/server/booking/pdf";
import { buildInquiryWhatsAppMessage, buildWhatsAppUrl } from "../../src/server/booking/whatsapp";
import { localDemo } from "../../src/server/config";

describe("booking crypto & signed download URLs", () => {
  test("sensitive fields encrypt and decrypt via AES-256-GCM and reject tampering", () => {
    const plain = { cnp: "1900101123456", id_series_number: "CJ 123456" };
    const encrypted = encryptSensitive(plain);
    expect(encrypted.ciphertext).not.toContain("1900101123456");
    expect(decryptSensitive(encrypted)).toEqual(plain);

    const tampered = { ...encrypted, ciphertext: Buffer.from("tampered").toString("base64") };
    expect(() => decryptSensitive(tampered)).toThrow();
  });

  test("tokens hash deterministically and booking references match BA-XXXXXXXX", () => {
    const token = generateToken();
    expect(token.raw.length).toBeGreaterThanOrEqual(40);
    expect(hashToken(token.raw)).toBe(token.hash);
    expect(generateBookingReference()).toMatch(/^BA-[A-Z2-9]{8}$/);
  });

  test("signed contract download URLs verify until expiry and reject tampering", () => {
    const id = crypto.randomUUID();
    const now = Date.parse("2026-12-13T12:00:00Z");
    const signed = signContractDownload(id, 300, now);
    expect(verifyContractDownload(id, signed.exp, signed.sig, now + 60_000)).toBe(true);
    expect(verifyContractDownload(id, signed.exp, signed.sig, now + 301_000)).toBe(false);
    expect(verifyContractDownload(crypto.randomUUID(), signed.exp, signed.sig, now + 1000)).toBe(false);
    expect(verifyContractDownload(id, signed.exp, `${signed.sig.slice(0, -1)}X`, now + 1000)).toBe(false);
  });

  test("localDemo handles missing BETTER_AUTH_URL in CI without throwing and stays false on non-loopback hosts", () => {
    const prevDemo = process.env.ALLOW_DEMO_DATA;
    const prevUrl = process.env.BETTER_AUTH_URL;
    try {
      process.env.ALLOW_DEMO_DATA = "true";
      delete process.env.BETTER_AUTH_URL;
      expect(localDemo()).toBe(true);

      process.env.BETTER_AUTH_URL = "https://bookingartisti.com";
      expect(localDemo()).toBe(false);

      process.env.BETTER_AUTH_URL = "http://localhost:3000";
      expect(localDemo()).toBe(true);

      process.env.ALLOW_DEMO_DATA = "false";
      expect(localDemo()).toBe(false);
    } finally {
      if (prevDemo === undefined) delete process.env.ALLOW_DEMO_DATA;
      else process.env.ALLOW_DEMO_DATA = prevDemo;
      if (prevUrl === undefined) delete process.env.BETTER_AUTH_URL;
      else process.env.BETTER_AUTH_URL = prevUrl;
    }
  });
});

describe("configurable contract field schema", () => {
  const sampleSchema = parseFieldSchema([
    {
      key: "client_name", type: "text", labels: { ro: "Nume", en: "Name" },
      required: true, enabled: true, sensitivity: "normal", placeholder: "client_name", maxLength: 120,
    },
    {
      key: "cnp", type: "text", labels: { ro: "CNP", en: "CNP" },
      required: true, enabled: false, sensitivity: "sensitive", placeholder: "cnp", maxLength: 13, pattern: "^[0-9]{13}$",
    },
  ]);

  test("ignores disabled sensitive ID fields and requires all three checkboxes", () => {
    const schema = buildContractFormSchema(sampleSchema);
    expect(schema.safeParse({
      fields: { client_name: "Ion Popescu" },
      acceptTerms: true,
      confirmAccuracy: true,
      confirmPrivacy: true,
    }).success).toBe(true);

    // Missing any checkbox fails.
    expect(schema.safeParse({
      fields: { client_name: "Ion Popescu" },
      acceptTerms: true,
      confirmAccuracy: false,
      confirmPrivacy: true,
    }).success).toBe(false);
  });
});

describe("WhatsApp prefilled inquiry links", () => {
  test("builds localized RO and EN messages and sanitized wa.me URLs", () => {
    const msg = buildInquiryWhatsAppMessage({
      locale: "ro",
      reference: "BA-TEST1234",
      artistName: "Orbita Demo",
      slots: [{ eventDate: "2026-12-26", start: Date.parse("2026-12-26T14:00:00Z"), end: Date.parse("2026-12-26T16:00:00Z") }],
      eventType: "Nuntă",
      city: "Brașov",
      shareUrl: "https://bookingartisti.com/rezervare/abc",
    });
    expect(msg).toContain("BA-TEST1234");
    expect(msg).toContain("Orbita Demo");
    expect(msg).toContain("Brașov");
    expect(msg).toContain("16:00–18:00");

    const url = buildWhatsAppUrl("+40 700 000 011", msg);
    expect(url).toMatch(/^https:\/\/wa\.me\/40700000011\?text=/);
    expect(buildWhatsAppUrl("", msg)).toBeNull();
  });
});

describe("contract PDF rendering with Romanian diacritics", () => {
  test("interpolates placeholders and renders a valid light-mode PDF with comma-below diacritics", async () => {
    const body = "CONTRACT {{reference}}\n\n1. Părțile\nArtist: {{artist_name}}, oraș: {{location_city}}, diacritice: ă â î ș ț Ă Â Î Ș Ț.";
    const resolved = interpolateContract(body, { reference: "BA-RO2026", artist_name: "Ștefan Țuțuianu", location_city: "Brașov" });
    expect(resolved).toContain("Ștefan Țuțuianu");
    expect(resolved).toContain("Brașov");

    const { buffer, sha256 } = await renderContractPdf({
      locale: "ro",
      reference: "BA-RO2026",
      templateKey: "standard-booking",
      templateVersion: 1,
      body,
      variables: { reference: "BA-RO2026", artist_name: "Ștefan Țuțuianu", location_city: "Brașov" },
      signedAt: new Date("2026-12-13T12:00:00Z"),
    });
    expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buffer.length).toBeGreaterThan(2000);
    expect(sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
