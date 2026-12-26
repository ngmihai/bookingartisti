import { cleanQuery, searchSchema, searchDate } from "@/search-schema";
import { checkArtistAvailability } from "@/server/artist-search";
import { getDb } from "@/server/db";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/artists/[slug]/availability">) {
  const budget = await consumeLimit("discovery", requestAddress(request.headers), 120, 60);
  if (!budget.allowed)
    return new Response(null, { status: 429, headers: { "Retry-After": String(budget.retryAfterSeconds) } });
  const parsed = searchSchema
    .pick({ city: true })
    .extend({ date: searchDate })
    .safeParse(cleanQuery(Object.fromEntries(new URL(request.url).searchParams)));
  if (!parsed.success) return Response.json({ error: "invalid_filters" }, { status: 400 });
  const data = parsed.data;
  try {
    const result = await checkArtistAvailability(getDb(), (await ctx.params).slug, data.date, data.city);
    return Response.json(result, { status: result ? 200 : 404, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
