import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { signOut } from "@/app/account-actions";
import { redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();
  if (!actor) return redirect({ locale: await getLocale(), href: "/login" });
  const t = await getTranslations("Portal");
  return (
    <>
      <div className="mb-10 flex items-center justify-between border-y border-rule py-4">
        <p className="eyebrow"><span className="status-dot" />{t(actor.role)}</p>
        <form action={signOut}>
          <button className="text-link">{t("signOut")}</button>
        </form>
      </div>
      {children}
    </>
  );
}
