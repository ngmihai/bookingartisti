"use client";

import { useTranslations } from "next-intl";
import { SiteHeader } from "@/components/site-header";
import { Link } from "@/i18n/navigation";

export default function LocaleError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("Home");

  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={false} />
      <main className="flex flex-1 items-center justify-center py-16">
        <div className="panel grid max-w-lg gap-5">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {t("errorTitle")}<span className="text-accent">.</span>
          </h1>
          <p className="text-muted">{t("errorDescription")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="primary" onClick={() => reset()}>
              {t("retry")}
            </button>
            <Link href="/" className="month-link inline-flex min-h-11 items-center">
              {t("backHome")}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
