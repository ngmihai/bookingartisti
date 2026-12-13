import { z } from "zod";
import { getActor } from "@/server/auth";
import { loadDashboardBookingDetail } from "@/server/booking/queries";
import { getDb } from "@/server/db";

export async function GET(request: Request, context: RouteContext<"/api/v1/bookings/[id]">) {
  const actor = await getActor();
  if (!actor) return new Response(null, { status: 401 });
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  const url = new URL(request.url);
  const locale = url.searchParams.get("locale") === "en" ? "en" : "ro";
  try {
    const booking = await loadDashboardBookingDetail(getDb(), actor, id, locale);
    if (!booking) return new Response(null, { status: 404 });
    return Response.json(booking, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
