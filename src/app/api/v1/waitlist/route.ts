import { NextResponse } from "next/server";
import { z } from "zod";
import { waitlistJoinSchema } from "@/booking-schema";
import { joinWaitlist } from "@/server/booking/waitlist";
import { getDb } from "@/server/db";

const ipSchema = z.union([z.ipv4(), z.ipv6()]);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, code: "invalid_input" }, { status: 400 });
  }
  const parsed = waitlistJoinSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "invalid_input" }, { status: 400 });
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? request.headers.get("x-real-ip")?.trim()
    ?? "";
  const parsedIp = ipSchema.safeParse(forwarded);
  const requestId = crypto.randomUUID();

  try {
    const result = await joinWaitlist(getDb(), parsed.data, {
      requestId,
      ip: parsedIp.success ? parsedIp.data : null,
      userAgent: request.headers.get("user-agent")?.slice(0, 512) ?? null,
    });
    if (result.ok) {
      return NextResponse.json(result, { status: 201 });
    }
    const statusMap: Record<string, number> = {
      bot_check_failed: 403,
      artist_not_found: 404,
      waitlist_disabled: 403,
      invalid_slot: 400,
      slot_free: 409,
      already_waiting: 409,
      too_many_entries: 429,
    };
    return NextResponse.json(result, { status: statusMap[result.code] ?? 400 });
  } catch {
    console.error("Waitlist creation error", { requestId });
    return NextResponse.json({ ok: false, code: "failed" }, { status: 500 });
  }
}
