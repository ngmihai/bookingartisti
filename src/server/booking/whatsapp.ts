import { Temporal } from "@js-temporal/polyfill";
import type { Locale } from "next-intl";
import { isNextLocalDay } from "./choices";

const bucharest = "Europe/Bucharest";

export type FormattedSlot = { eventDate: string; start: number; end: number };

export function formatSlotSummary(slot: FormattedSlot, locale: Locale) {
  const day = new Intl.DateTimeFormat(locale, {
    timeZone: bucharest, day: "numeric", month: "short", year: "numeric",
  });
  const clock = new Intl.DateTimeFormat(locale, {
    timeZone: bucharest, hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const atNoon = Temporal.PlainDate.from(slot.eventDate).toPlainDateTime("12:00")
    .toZonedDateTime(bucharest).epochMilliseconds;
  const startLabel = clock.format(slot.start) + (isNextLocalDay(slot.start, slot.eventDate) ? " (+1)" : "");
  const endLabel = clock.format(slot.end) + (isNextLocalDay(slot.end, slot.eventDate) ? " (+1)" : "");
  return `${day.format(atNoon)}, ${startLabel}–${endLabel}`;
}

export function formatBucharestDateTime(instant: Date | number, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: bucharest, dateStyle: "medium", timeStyle: "short", hour12: false,
  }).format(instant);
}

export function buildInquiryWhatsAppMessage({
  locale, reference, artistName, slots, eventType, city, shareUrl,
}: {
  locale: Locale;
  reference: string;
  artistName: string;
  slots: readonly FormattedSlot[];
  eventType: string;
  city: string;
  shareUrl: string;
}) {
  const schedule = slots.map((slot) => `- ${formatSlotSummary(slot, locale)}`).join("\n");
  if (locale === "en") {
    return [
      `Hello! I submitted a booking inquiry for ${artistName} (${reference}).`,
      `Event type: ${eventType}`,
      `City: ${city}`,
      `Requested schedule (Romania time):`,
      schedule,
      `Details & status: ${shareUrl}`,
    ].join("\n");
  }
  return [
    `Bună ziua! Am trimis o solicitare de rezervare pentru ${artistName} (${reference}).`,
    `Tip eveniment: ${eventType}`,
    `Oraș: ${city}`,
    `Program solicitat (ora României):`,
    schedule,
    `Detalii și status: ${shareUrl}`,
  ].join("\n");
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string) {
  const candidate = phone?.trim() || process.env.AGENCY_WHATSAPP_PHONE?.trim() || "";
  const digits = candidate.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
