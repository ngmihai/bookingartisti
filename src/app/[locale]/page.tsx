import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Record } from "@/components/record";
import { SiteHeader } from "@/components/site-header";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getActor } from "@/server/auth";

export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("Home");
  const actor = await getActor();
  const format = await getFormatter();

  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={Boolean(actor)} />
      <main className="hero grid flex-1 items-center">
        <div>
          <p className="flex items-center gap-3 text-xs font-bold tracking-[0.2em] uppercase">
            <span className="status-dot ml-1 size-2 rounded-full bg-accent" />
            {t("status")}
          </p>
          <h1 className="mt-6 font-bold sm:mt-8">
            {t.rich("heading", {
              line: (text) => <span className="block">{text}</span>,
              accent: (text) => <span className="text-accent">{text}</span>,
            })}
          </h1>
          <p className="description mt-6 max-w-[22em] leading-relaxed text-pretty text-muted sm:mt-8">
            {t("description")}
          </p>
        </div>
        <Record brand={t("brand")} />
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-rule py-6 text-sm font-medium text-muted sm:py-8">
        <span>{t("copyright", { year: format.dateTime(new Date(), { year: "numeric" }) })}</span>
        <a className="font-bold text-ink hover:underline" href={getPathname({ locale, href: actor ? "/dashboard" : "/login" })}>
          {t(actor ? "dashboard" : "access")} <span aria-hidden="true">↗</span>
        </a>
        <span className="hidden items-center gap-2 sm:flex">
          <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="12" cy="12" r="10" />
            <ellipse cx="12" cy="12" rx="4.5" ry="10" />
            <path d="M2 12h20" />
          </svg>
          {t("country")}
        </span>
      </footer>
    </div>
  );
}
