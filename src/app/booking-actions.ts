"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import {
  cancelBookingSchema,
  clientLookupSchema,
  confirmInquirySchema,
  declineInquirySchema,
  extendHoldSchema,
  inquirySchema,
  markAvansPaidSchema,
  waitlistClaimSchema,
  waitlistJoinSchema,
  waitlistOverrideSchema,
} from "@/booking-schema";
import { getActor } from "@/server/auth";
import {
  issueContractLinkFromPortal,
  loadClientPortal,
  requestClientPortalLink,
  withdrawWaitlistFromPortal,
} from "@/server/booking/client-portal";
import { markAvansPaid } from "@/server/booking/payments";
import { inspectActionToken } from "@/server/booking/queries";
import {
  cancelBooking,
  confirmInquiry,
  createInquiry,
  declineInquiry,
  extendHold,
  recordWhatsAppClick,
  rotateShareToken,
  signContract,
} from "@/server/booking/service";
import {
  claimWaitlistOffer,
  inspectWaitlistClaimToken,
  inspectWaitlistVerifyToken,
  inspectWaitlistWithdrawToken,
  joinWaitlist,
  overrideWaitlistPromotion,
  verifyWaitlistEntry,
  withdrawWaitlistEntry,
} from "@/server/booking/waitlist";
import { getDb } from "@/server/db";
import { checkRateLimit } from "@/server/rate-limit";

const ipSchema = z.union([z.ipv4(), z.ipv6()]);

async function requestMeta() {
  const hdrs = await headers();
  const forwarded = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? hdrs.get("x-real-ip")?.trim()
    ?? "";
  const parsedIp = ipSchema.safeParse(forwarded);
  return {
    requestId: crypto.randomUUID(),
    ip: parsedIp.success ? parsedIp.data : null,
    userAgent: hdrs.get("user-agent")?.slice(0, 512) ?? null,
  };
}

function revalidateBookingViews() {
  revalidatePath("/[locale]/artists/[slug]", "page");
  revalidatePath("/[locale]/dashboard/bookings", "page");
  revalidatePath("/[locale]/dashboard/bookings/[id]", "page");
  revalidatePath("/[locale]/dashboard/waitlist", "page");
}

export async function submitInquiryAction(raw: unknown) {
  const parsed = inquirySchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  const meta = await requestMeta();
  if (meta.ip && !checkRateLimit(`sa:inquiry:${meta.ip}`, { limit: 30, windowMs: 10 * 60_000 }).allowed) {
    return { ok: false as const, code: "too_many_holds" as const };
  }
  try {
    const result = await createInquiry(getDb(), parsed.data, meta);
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function recordWhatsAppClickAction(shareToken: string) {
  if (!z.string().min(16).max(128).safeParse(shareToken).success) return false;
  try {
    return await recordWhatsAppClick(getDb(), shareToken);
  } catch {
    return false;
  }
}

export async function inspectActionTokenAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) return null;
  const locale = await getLocale();
  try {
    return await inspectActionToken(getDb(), rawToken, locale);
  } catch {
    return null;
  }
}

export async function executeActionTokenAction(
  rawToken: string,
  decision: "confirm" | "decline",
  rawReason = "",
) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const meta = await requestMeta();
  try {
    if (decision === "confirm") {
      const result = await confirmInquiry(getDb(), { actionToken: rawToken }, {}, meta);
      if (result.ok) revalidateBookingViews();
      return result;
    }
    const parsed = declineInquirySchema.safeParse({ reason: rawReason });
    if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
    const result = await declineInquiry(getDb(), { actionToken: rawToken }, parsed.data.reason, meta);
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function confirmBookingAction(bookingId: string, rawInput: unknown = {}) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = confirmInquirySchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await confirmInquiry(getDb(), { bookingId, actor }, parsed.data, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function declineBookingAction(bookingId: string, rawInput: unknown = {}) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = declineInquirySchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await declineInquiry(getDb(), { bookingId, actor }, parsed.data.reason, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function signContractAction(rawToken: string, rawPayload: unknown) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) {
    return { ok: false as const, code: "not_found" as const };
  }
  try {
    const result = await signContract(getDb(), rawToken, rawPayload, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function markAvansPaidAction(bookingId: string, rawInput: unknown = {}) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = markAvansPaidSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const meta = await requestMeta();
    const result = await markAvansPaid(getDb(), bookingId, {
      provider: "manual",
      actor,
      amountMinor: parsed.data.amountMinor,
      currency: parsed.data.currency,
      providerRef: parsed.data.providerRef,
      requestId: meta.requestId,
      ip: meta.ip,
    });
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function cancelBookingAction(bookingId: string, rawInput: unknown = {}) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = cancelBookingSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await cancelBooking(getDb(), bookingId, actor, parsed.data.reason, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function extendHoldAction(bookingId: string, rawInput: unknown) {
  const actor = await getActor();
  if (actor?.role !== "admin" || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = extendHoldSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await extendHold(
      getDb(),
      bookingId,
      actor,
      parsed.data.extraHours,
      parsed.data.reason,
      await requestMeta(),
    );
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function rotateShareTokenAction(bookingId: string) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const locale = await getLocale();
  try {
    const result = await rotateShareToken(getDb(), bookingId, actor, locale, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function requestClientPortalAction(rawEmail: unknown) {
  const parsed = clientLookupSchema.safeParse({ email: rawEmail });
  if (!parsed.success) return { ok: false as const, code: "invalid_email" as const };
  const locale = await getLocale();
  const meta = await requestMeta();
  if (meta.ip && !checkRateLimit(`sa:portal:${meta.ip}`, { limit: 20, windowMs: 10 * 60_000 }).allowed) {
    // Still return generic ok to prevent enumeration / abuse.
    return { ok: true as const };
  }
  try {
    await requestClientPortalLink(getDb(), parsed.data.email, locale, meta);
    return { ok: true as const };
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function loadClientPortalAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) return null;
  const locale = await getLocale();
  try {
    return await loadClientPortal(getDb(), rawToken, locale);
  } catch {
    return null;
  }
}

export async function openContractFromPortalAction(rawToken: string, bookingId: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success || !z.uuid().safeParse(bookingId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  try {
    return await issueContractLinkFromPortal(getDb(), rawToken, bookingId);
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function withdrawWaitlistFromPortalAction(rawToken: string, entryId: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success || !z.uuid().safeParse(entryId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  try {
    const result = await withdrawWaitlistFromPortal(getDb(), rawToken, entryId, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function joinWaitlistAction(raw: unknown) {
  const parsed = waitlistJoinSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  const meta = await requestMeta();
  if (meta.ip && !checkRateLimit(`sa:waitlist:${meta.ip}`, { limit: 30, windowMs: 10 * 60_000 }).allowed) {
    return { ok: false as const, code: "too_many_entries" as const };
  }
  try {
    const result = await joinWaitlist(getDb(), parsed.data, meta);
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function inspectWaitlistVerifyAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) return null;
  try {
    return await inspectWaitlistVerifyToken(getDb(), rawToken);
  } catch {
    return null;
  }
}

export async function verifyWaitlistAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) {
    return { ok: false as const, code: "not_found" as const };
  }
  try {
    const result = await verifyWaitlistEntry(getDb(), rawToken, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function inspectWaitlistWithdrawAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) return null;
  try {
    return await inspectWaitlistWithdrawToken(getDb(), rawToken);
  } catch {
    return null;
  }
}

export async function withdrawWaitlistAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) {
    return { ok: false as const, code: "not_found" as const };
  }
  try {
    const result = await withdrawWaitlistEntry(getDb(), { withdrawToken: rawToken }, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function inspectWaitlistClaimAction(rawToken: string) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) return null;
  try {
    return await inspectWaitlistClaimToken(getDb(), rawToken);
  } catch {
    return null;
  }
}

export async function claimWaitlistOfferAction(rawToken: string, rawInput: unknown) {
  if (!z.string().min(16).max(128).safeParse(rawToken).success) {
    return { ok: false as const, code: "not_found" as const };
  }
  const parsed = waitlistClaimSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await claimWaitlistOffer(getDb(), rawToken, parsed.data, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function overrideWaitlistAction(entryId: string, rawInput: unknown) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(entryId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const parsed = waitlistOverrideSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await overrideWaitlistPromotion(getDb(), entryId, actor, parsed.data.reason, await requestMeta());
    if (result.ok) revalidateBookingViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}
