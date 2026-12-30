"use client";

import { useLocale, useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { getPathname, Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SoundMark } from "./record";
import { ThemeSwitcher } from "./theme-switcher";

const hashRoutes = new Set([
  "/verify",
  "/booking/action",
  "/my-bookings",
  "/waitlist/verify",
  "/waitlist/claim",
  "/waitlist/withdraw",
]);

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const locale = useLocale();
  const path = usePathname();
  const params = useParams();
  const language = useTranslations("Language");
  const t = useTranslations("Home");
  const localized = (option: "ro" | "en") => {
    if (path === "/artists/[slug]" && typeof params.slug === "string") {
      return getPathname({ locale: option, href: { pathname: path, params: { slug: params.slug } } });
    }
    if ((path === "/dashboard/[id]" || path === "/dashboard/bookings/[id]") && typeof params.id === "string") {
      return getPathname({ locale: option, href: { pathname: path, params: { id: params.id } } });
    }
    if ((path === "/booking/[token]" || path === "/contract/[token]") && typeof params.token === "string") {
      return getPathname({ locale: option, href: { pathname: path, params: { token: params.token } } });
    }
    if (
      path === "/artists/[slug]" || path === "/dashboard/[id]" || path === "/dashboard/bookings/[id]"
      || path === "/booking/[token]" || path === "/contract/[token]"
    ) {
      return getPathname({ locale: option, href: "/" });
    }
    return getPathname({ locale: option, href: path });
  };


  const isPortal = path === "/login" || path.startsWith("/dashboard");

  const navLinkClass = (active: boolean) =>
    `inline-flex min-h-11 flex-auto items-center justify-center rounded-full px-2.5 text-[13px] font-bold whitespace-nowrap transition-colors sm:px-3.5 sm:text-sm lg:min-h-11 lg:flex-initial lg:rounded-none lg:border-0 lg:bg-transparent lg:px-1 ${
      active
        ? "border border-ink bg-control text-ink lg:underline lg:decoration-accent lg:decoration-2 lg:underline-offset-6"
        : "border border-rule bg-surface text-muted hover:border-ink hover:text-ink lg:hover:text-ink"
    }`;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3 py-4 sm:py-6 lg:flex-nowrap lg:gap-x-6">
      <a
        href={getPathname({ locale, href: "/" })}
        className="order-1 flex min-h-11 shrink-0 items-center gap-1.5 max-[360px]:text-[13px] text-base font-extrabold tracking-[-0.05em] whitespace-nowrap sm:gap-2 sm:text-xl lg:text-2xl"
      >
        <SoundMark className="size-6 shrink-0 max-[360px]:hidden text-accent sm:size-8 lg:size-9" />
        {t("brand")}
      </a>

      <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-3 lg:order-3 lg:gap-4">
        <nav aria-label={language("label")} className="flex items-center gap-0.5 text-sm font-bold sm:gap-1">
          {routing.locales.map((option) => (
            <a
              key={option}
              href={localized(option)}
              onClick={(event) => {
                const url = new URL(event.currentTarget.href);
                url.search = window.location.search;
                if (hashRoutes.has(path)) url.hash = window.location.hash;
                event.currentTarget.href = `${url.pathname}${url.search}${url.hash}`;
              }}
              lang={option}
              hrefLang={option}
              aria-label={language(option)}
              aria-current={option === locale ? "page" : undefined}
              className="inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-muted hover:text-ink max-[430px]:aria-[current]:hidden aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-accent aria-[current]:decoration-2 aria-[current]:underline-offset-6"
            >
              {language(`${option}Short`)}
            </a>
          ))}
        </nav>
        <span className="hidden h-5 border-l border-rule sm:block" />
        <ThemeSwitcher signedIn={signedIn} />
      </div>

      <nav
        aria-label={t("brand")}
        className={`flex w-full flex-wrap items-center gap-1.5 border-t border-rule pt-3 order-3 lg:order-2 lg:ml-auto lg:w-auto lg:items-center lg:gap-5 lg:border-t-0 lg:pt-0`}
      >
        <Link
          href="/artists"
          aria-current={path === "/artists" || path === "/artists/[slug]" ? "page" : undefined}
          className={navLinkClass(path === "/artists" || path === "/artists/[slug]")}
        >
          {t("browse")}
        </Link>
        <Link
          href="/my-bookings"
          aria-current={path === "/my-bookings" ? "page" : undefined}
          className={navLinkClass(path === "/my-bookings")}
        >
          {t("myBookings")}
        </Link>
        <Link
          href={signedIn ? "/dashboard" : "/login"}
          aria-current={isPortal ? "page" : undefined}
          className={`inline-flex min-h-11 flex-auto items-center justify-center gap-1.5 rounded-full px-2.5 text-[13px] font-bold whitespace-nowrap transition-colors sm:px-3.5 sm:text-sm lg:min-h-11 lg:flex-initial lg:px-3.5 lg:py-1.5 ${
            isPortal
              ? "border border-ink bg-control text-ink"
              : "border border-rule bg-surface text-ink hover:border-ink"
          }`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="hidden size-4 shrink-0 text-accent sm:inline-block" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="8" r="4" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
          <span className="lg:hidden">{t(signedIn ? "dashboardShort" : "accessShort")}</span>
          <span className="hidden lg:inline">{t(signedIn ? "dashboard" : "access")}</span>
        </Link>
      </nav>
    </header>
  );
}
