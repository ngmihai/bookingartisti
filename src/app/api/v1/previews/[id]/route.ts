import { z } from "zod";
import { getActor } from "@/server/auth";
import { loadPublicPreview } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { loadOwnedPreview } from "@/server/profiles";

function parseByteRange(header: string, total: number): { start: number; end: number } | "invalid" {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= total || end < start) {
    return "invalid";
  }
  return { start, end };
}

export async function GET(request: Request, context: RouteContext<"/api/v1/previews/[id]">) {
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });

  try {
    const db = getDb();
    const actor = await getActor();
    const owned = actor ? await loadOwnedPreview(db, actor, id) : null;
    const found = owned ?? (await loadPublicPreview(db, id));
    if (!found) return new Response(null, { status: 404 });

    const { buffer, mimeType } = found;
    const total = buffer.length;
    const commonHeaders = {
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes",
      "Cache-Control": owned ? "private, no-store" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    };

    const rangeHeader = request.headers.get("range");
    if (rangeHeader) {
      const range = parseByteRange(rangeHeader, total);
      if (range === "invalid") {
        return new Response(null, {
          status: 416,
          headers: { ...commonHeaders, "Content-Range": `bytes */${total}` },
        });
      }
      const chunk = buffer.subarray(range.start, range.end + 1);
      return new Response(new Uint8Array(chunk), {
        status: 206,
        headers: {
          ...commonHeaders,
          "Content-Range": `bytes ${range.start}-${range.end}/${total}`,
          "Content-Length": String(chunk.length),
        },
      });
    }

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...commonHeaders,
        "Content-Length": String(total),
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
