import sharp from "sharp";
import { z } from "zod";
import { getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { loadPhoto } from "@/server/profiles";

export async function GET(request: Request, context: RouteContext<"/api/v1/photos/[id]">) {
  const actor = await getActor();
  const { id } = await context.params;
  const width = z.enum(["128", "256", "512"]).safeParse(new URL(request.url).searchParams.get("w") ?? "512");
  if (!actor || !z.uuid().safeParse(id).success || !width.success) return new Response(null, { status: 404 });
  try {
    const image = await loadPhoto(getDb(), actor, id);
    if (!image) return new Response(null, { status: 404 });
    const content = width.data === "512" ? image : await sharp(image).resize(Number(width.data)).webp().toBuffer();
    return new Response(new Uint8Array(content), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
