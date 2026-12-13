import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { getActor } from "@/server/auth";
import "./account.css";

export async function generateMetadata() {
  const t = await getTranslations("Portal");
  return { title: t("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={Boolean(await getActor())} />
      <main className="account flex flex-1 flex-col pb-12">{children}</main>
    </div>
  );
}
