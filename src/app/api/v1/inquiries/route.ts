import { z } from "zod";
import { inquirySchema } from "@/booking-schema";
import { createInquiry } from "@/server/booking/service";
import { getDb } from "@/server/db";
import { checkRateLimit } from "@/server/rate-limit";

const ipSchema = z.union([z.ipv4(), z.ipv6()]);

export async function POST(request: Request) {
  const rawIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? request.headers.get("x-real-ip")?.trim()
    ?? "";
  const ip = ipSchema.safeParse(rawIp);
  if (ip.success) {
    const rate = checkRateLimit(`api:inquiry:${ip.data}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!rate.allowed) {
      return Response.json(
        { ok: false, code: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" } },
      );
    }
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, code: "invalid_input" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const parsed = inquirySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ ok: false, code: "invalid_input" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const requestId = crypto.randomUUID();
  try {
    const result = await createInquiry(getDb(), parsed.data, {
      requestId,
      ip: ip.success ? ip.data : null,
      userAgent: request.headers.get("user-agent")?.slice(0, 512) ?? null,
    });
    if (result.ok) {
      return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
    }
    const statusMap = {
      bot_check_failed: 403,
      artist_not_found: 404,
      invalid_event_type: 400,
      invalid_slot: 400,
      slot_taken: 409,
      too_many_holds: 429,
    } as const;
    return Response.json(result, { status: statusMap[result.code], headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Inquiry creation error", { requestId });
    return Response.json({ ok: false, code: "failed" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
