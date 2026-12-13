"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import {
  cancelBookingSchema,
  confirmInquirySchema,
  declineInquirySchema,
  extendHoldSchema,
  inquirySchema,
  markAvansPaidSchema,
} from "@/booking-schema";
import { getActor } from "@/server/auth";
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
import { getDb } from "@/server/db";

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
}

export async function submitInquiryAction(raw: unknown) {
  const parsed = inquirySchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, code: "invalid_input" as const };
  try {
    const result = await createInquiry(getDb(), parsed.data, await requestMeta());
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
