import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { signOut } from "@/app/account-actions";
import { Link, redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";
import { mcpEnabled } from "@/server/mcp/config";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();
  if (!actor) return redirect({ locale: await getLocale(), href: "/login" });
  const t = await getTranslations("Portal");
  const agency = await getTranslations("Agency");
  return (
    <>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-y border-rule py-3 sm:mb-10 sm:py-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <p className="eyebrow"><span className="status-dot" />{t(actor.role)}</p>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-bold">
            <Link className="text-link inline-flex min-h-11 items-center" href="/dashboard">{t(actor.role === "admin" ? "roster" : "artist")}</Link>
            <Link className="text-link inline-flex min-h-11 items-center" href="/dashboard/bookings">{t("bookings")}</Link>
            <Link className="text-link inline-flex min-h-11 items-center" href="/dashboard/waitlist">{t("waitlist")}</Link>
            {actor.role === "admin" && mcpEnabled() && (
              <Link className="text-link inline-flex min-h-11 items-center" href="/dashboard/agency">{agency("title")}</Link>
            )}
          </nav>
        </div>
        <form action={signOut}>
          <button className="text-link inline-flex min-h-11 items-center">{t("signOut")}</button>
        </form>
      </div>
      {children}
    </>
  );
}
