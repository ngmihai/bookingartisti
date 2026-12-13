import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { signOut } from "@/app/account-actions";
import { Link, redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();
  if (!actor) return redirect({ locale: await getLocale(), href: "/login" });
  const t = await getTranslations("Portal");
  return (
    <>
      <div className="mb-10 flex flex-wrap items-center justify-between gap-4 border-y border-rule py-4">
        <div className="flex flex-wrap items-center gap-5">
          <p className="eyebrow"><span className="status-dot" />{t(actor.role)}</p>
          <nav className="flex flex-wrap items-center gap-4 text-sm font-bold">
            <Link className="text-link" href="/dashboard">{t(actor.role === "admin" ? "roster" : "artist")}</Link>
            <Link className="text-link" href="/dashboard/bookings">{t("bookings")}</Link>
            <Link className="text-link" href="/dashboard/waitlist">{t("waitlist")}</Link>
          </nav>
        </div>
        <form action={signOut}>
          <button className="text-link">{t("signOut")}</button>
        </form>
      </div>
      {children}
    </>
  );
}
