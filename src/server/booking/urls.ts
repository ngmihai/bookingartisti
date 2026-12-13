import type { Locale } from "next-intl";
import { publicOrigin } from "../config";

export function bookingShareUrl(locale: Locale, token: string) {
  const path = locale === "en" ? `/en/booking/${token}` : `/rezervare/${token}`;
  return new URL(path, publicOrigin()).href;
}

export function bookingActionUrl(locale: Locale, token: string) {
  const path = locale === "en" ? "/en/booking/action" : "/rezervare/actiune";
  return `${new URL(path, publicOrigin()).href}#${token}`;
}

export function contractSignUrl(locale: Locale, token: string) {
  const path = locale === "en" ? `/en/contract/${token}` : `/contract/${token}`;
  return new URL(path, publicOrigin()).href;
}

export function dashboardBookingUrl(locale: Locale, bookingId: string) {
  const path = locale === "en"
    ? `/en/dashboard/bookings/${bookingId}`
    : `/dashboard/rezervari/${bookingId}`;
  return new URL(path, publicOrigin()).href;
}
