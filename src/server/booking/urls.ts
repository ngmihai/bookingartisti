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

export function myBookingsUrl(locale: Locale, token: string) {
  const path = locale === "en" ? "/en/my-bookings" : "/rezervarile-mele";
  return `${new URL(path, publicOrigin()).href}#${token}`;
}

export function waitlistVerifyUrl(locale: Locale, token: string) {
  const path = locale === "en" ? "/en/waitlist/verify" : "/lista-asteptare/confirma";
  return `${new URL(path, publicOrigin()).href}#${token}`;
}

export function waitlistClaimUrl(locale: Locale, token: string) {
  const path = locale === "en" ? "/en/waitlist/claim" : "/lista-asteptare/revendica";
  return `${new URL(path, publicOrigin()).href}#${token}`;
}

export function waitlistWithdrawUrl(locale: Locale, token: string) {
  const path = locale === "en" ? "/en/waitlist/withdraw" : "/lista-asteptare/retragere";
  return `${new URL(path, publicOrigin()).href}#${token}`;
}

export function artistIcsFeedUrl(token: string) {
  return new URL(`/api/v1/calendar/${token}/feed.ics`, publicOrigin()).href;
}
