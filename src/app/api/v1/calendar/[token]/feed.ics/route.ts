import { loadArtistIcsFeed } from "@/server/booking/ics";
import { getDb } from "@/server/db";

export async function GET(_request: Request, context: RouteContext<"/api/v1/calendar/[token]/feed.ics">) {
  const { token } = await context.params;
  if (!token || token.length < 16 || token.length > 128) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const feed = await loadArtistIcsFeed(getDb(), token);
    if (!feed) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const safeSlug = feed.slug.replace(/[^a-z0-9-]/gi, "");
    return new Response(feed.body, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `inline; filename="bookingartisti-${safeSlug || "calendar"}.ics"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
