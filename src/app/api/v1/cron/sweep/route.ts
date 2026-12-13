import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/server/booking/cron-auth";
import { runAllSweeps } from "@/server/booking/jobs";
import { getDb } from "@/server/db";

async function handle(request: Request) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }
  const requestId = crypto.randomUUID();
  try {
    const summary = await runAllSweeps(getDb(), { requestId });
    return NextResponse.json({ ok: true, requestId, ...summary });
  } catch {
    console.error("Cron sweep failed", { requestId });
    return NextResponse.json({ ok: false, code: "failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
