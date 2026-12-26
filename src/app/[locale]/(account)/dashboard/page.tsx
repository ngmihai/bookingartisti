import {mcpEnabled} from "@/server/mcp/config";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArtistAvatar } from "@/components/artist-photo";
import { InviteForm, ResendButton } from "@/components/invite-form";
import { Link, redirect } from "@/i18n/navigation";
import { listArtists } from "@/server/artists";
import { getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { artists } from "@/server/db/schema";

export default async function Dashboard() {
  const actor = await getActor();
  const locale = await getLocale();
  if (!actor) return redirect({ locale, href: "/login" });
  const db = getDb();
  if (actor.role === "artist") {
    const [own] = await db.select({ id: artists.id }).from(artists).where(eq(artists.userId, actor.id));
    if (!own) notFound();
    return redirect({ locale, href: { pathname: "/dashboard/[id]", params: { id: own.id } } });
  }
  const t = await getTranslations("Portal");
  const agency=await getTranslations("Agency");
  const roster = await listArtists(db, actor);
  return (
    <>
      <h1>{t("roster")}<span className="text-accent">.</span></h1>
      {mcpEnabled()&&<Link href="/dashboard/agency" className="text-link inline-flex min-h-11 items-center">{agency("title")}</Link>}
      <div className="workspace mt-10">
        <InviteForm />
        <section className="min-w-0">
          <h2>{t("artists", { count: roster.length })}</h2>
          {roster.length === 0 && <p className="mt-5 text-muted">{t("empty")}</p>}
          <ul className="mt-5 border-t border-rule">
            {roster.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-4 border-b border-rule py-5">
                <Link href={{ pathname: "/dashboard/[id]", params: { id: item.id } }} className="group flex min-w-0 flex-1 items-center gap-3">
                  <ArtistAvatar
                    photoId={item.photoId}
                    alt={item.altText}
                    displayName={item.displayName}
                    size={44}
                    className="size-11 shrink-0 rounded-full object-cover"
                    monogramClassName="monogram size-11"
                  />
                  <span className="min-w-0 break-words">
                    <strong className="group-hover:underline">{item.displayName}</strong>
                    <span className="block text-sm text-muted">{item.slug}</span>
                  </span>
                </Link>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="genre">{t(item.isPublic ? "published" : "draft")}</span>
                  {item.verified ? (
                    <span className="text-sm text-muted">{t("active")}</span>
                  ) : (
                    <>
                      <span className="text-sm text-muted">{t("accountPending")}</span>
                      <ResendButton id={item.id} />
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
