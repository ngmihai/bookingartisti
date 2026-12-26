import { cleanQuery, searchSchema } from "@/search-schema";
import { searchArtists } from "@/server/artist-search";
import { getDb } from "@/server/db";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

export async function GET(request: Request) {
  const budget = await consumeLimit("discovery", requestAddress(request.headers), 120, 60);
  if (!budget.allowed)
    return new Response(null, { status: 429, headers: { "Retry-After": String(budget.retryAfterSeconds) } });
  const parsed = searchSchema.safeParse(cleanQuery(Object.fromEntries(new URL(request.url).searchParams)));
  if (!parsed.success) return Response.json({ error: "invalid_filters" }, { status: 400 });
  const data = parsed.data;
  try {
    const result = await searchArtists(getDb(), data);
    return Response.json(result, { status: result ? 200 : 404, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
