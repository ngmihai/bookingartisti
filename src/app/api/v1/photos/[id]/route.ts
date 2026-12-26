import sharp from "sharp";
import { z } from "zod";
import { getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { loadPublicPhoto } from "@/server/catalogue";
import { loadPhoto } from "@/server/profiles";

export async function GET(request: Request, context: RouteContext<"/api/v1/photos/[id]">) {
  const actor = await getActor();
  const { id } = await context.params;
  const width = z.enum(["128", "256", "512", "1024", "1600"]).safeParse(new URL(request.url).searchParams.get("w") ?? "512");
  if (!z.uuid().safeParse(id).success || !width.success) return new Response(null, { status: 404 });
  try {
    const db = getDb();
    const owned = actor ? await loadPhoto(db, actor, id) : null;
    const image = owned ?? await loadPublicPhoto(db, id);
    if (!image) return new Response(null, { status: 404 });
    const content = await sharp(image).resize({width:Number(width.data),withoutEnlargement:true}).webp().toBuffer();
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": owned ? "private, no-store" : "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
