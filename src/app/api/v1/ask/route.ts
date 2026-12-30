import { readJson } from "@/server/json-request";
import { NextRequest, NextResponse } from "next/server";
import { askSchema } from "@/ask-schema";
import { askEnabled } from "@/server/ask/provider";
import { ask } from "@/server/ask/service";
import { verifyTurnstile } from "@/server/booking/turnstile";
import { appOrigin } from "@/server/config";
import { getDb } from "@/server/db";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

export async function POST(req: NextRequest) {
  const fail = (status: number, error = "fallback") =>
    Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
  if (!askEnabled()) return fail(404);
  if (
    req.headers.get("origin") !== appOrigin() ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return fail(403);
  if (Number(req.headers.get("content-length")) > 8192) return fail(413);
  const ip = requestAddress(req.headers);
  if (!(await consumeLimit("ask", ip, 10, 600)).allowed) return fail(429);
  try {
    const parsed = askSchema.safeParse(await readJson(req, 8192));
    if (!parsed.success) return fail(400);
    if (
      !(await consumeLimit("ask-burst", ip, 3, 60)).allowed &&
      !(await verifyTurnstile(parsed.data.turnstileToken, ip === "unknown" ? null : ip))
    )
      return fail(403, "challenge");
    const key = req.cookies.get("ba_ask")?.value || crypto.randomUUID();
    if (!(await consumeLimit("ask-turn", key, 5, 1200)).allowed) return fail(429);
    const res = NextResponse.json(await ask(getDb(), parsed.data), {
      headers: { "Cache-Control": "no-store" },
    });
    if (!req.cookies.has("ba_ask"))
      res.cookies.set("ba_ask", key, {
        httpOnly: true,
        sameSite: "strict",
        secure: req.nextUrl.protocol === "https:",
        maxAge: 1200,
        path: "/api/v1/ask",
      });
    return res;
  } catch (error) {
    return fail(error instanceof RangeError ? 413 : error instanceof SyntaxError ? 400 : 503);
  }
}
