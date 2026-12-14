import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Record } from "@/components/record";
import { SiteHeader } from "@/components/site-header";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getActor } from "@/server/auth";
import { publicOrigin } from "@/server/config";

export async function generateMetadata({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: "Home" });
  const origin = publicOrigin();
  const url = (value: "ro" | "en") => new URL(getPathname({ locale: value, href: "/" }), origin).href;
  return {
    title: t("metadataTitle"),
    description: t("description"),
    alternates: { canonical: url(locale), languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } },
  };
}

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
          <h1 className="mt-4 font-bold sm:mt-8">
            {t.rich("heading", {
              line: (text) => <span className="block">{text}</span>,
              accent: (text) => <span className="text-accent">{text}</span>,
            })}
          </h1>
          <p className="description mt-4 max-w-[22em] leading-relaxed text-pretty text-muted sm:mt-8">
            {t("description")}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:mt-8 sm:gap-4 lg:justify-start">
            <a className="primary inline-flex items-center gap-2"
              href={getPathname({ locale, href: "/artists" })}>
              {t("browse")} <span aria-hidden="true">→</span>
            </a>
            <a className="month-link inline-flex min-h-11 items-center"
              href={getPathname({ locale, href: "/my-bookings" })}>
              {t("myBookings")}
            </a>
          </div>
          <div className="mt-4 flex justify-center lg:justify-start">
            <a
              href={getPathname({ locale, href: actor ? "/dashboard" : "/login" })}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rule bg-surface px-4 py-2 text-sm transition-colors hover:border-ink"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="8" r="4" />
                <path d="M5 20a7 7 0 0 1 14 0" />
              </svg>
              <span className="text-muted">{t(actor ? "artistDashboardPrompt" : "artistPrompt")}</span>
              <span className="font-bold text-ink">{t(actor ? "artistDashboardCta" : "artistCta")} <span aria-hidden="true">→</span></span>
            </a>
          </div>
        </div>
        <Record brand={t("brand")} />
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-rule py-6 text-sm font-medium text-muted sm:py-8">
        <span>{t("copyright", { year: format.dateTime(new Date(), { year: "numeric" }) })}</span>
        <a className="inline-flex min-h-11 items-center font-bold text-ink hover:underline" href={getPathname({ locale, href: actor ? "/dashboard" : "/login" })}>
          {t(actor ? "dashboard" : "access")} <span aria-hidden="true">↗</span>
        </a>
      </footer>
    </div>
  );
}
