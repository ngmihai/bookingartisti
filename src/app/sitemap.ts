import { eq } from "drizzle-orm";
import type { MetadataRoute } from "next";
import { getPathname } from "@/i18n/navigation";
import { publicOrigin } from "@/server/config";
import { getDb } from "@/server/db";
import { artists } from "@/server/db/schema";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = publicOrigin();
  const localized = (href: Parameters<typeof getPathname>[0]["href"]) => {
    const url = (locale: "ro" | "en") => new URL(getPathname({ locale, href }), origin).href;
    return { url: url("ro"), alternates: { languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } } };
  };
  const entries = [localized("/"), localized("/artists")];
  if (!process.env.DATABASE_URL) return entries;

  try {
    const published = await getDb().select({ slug: artists.slug }).from(artists).where(eq(artists.isPublic, true));
    entries.push(...published.map((artist) => localized({ pathname: "/artists/[slug]", params: { slug: artist.slug } })));
    return entries;
  } catch {
    return entries;
  }
}
