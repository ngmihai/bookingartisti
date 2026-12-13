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

  const navLinkClass = (active: boolean) =>
    `inline-flex min-h-11 items-center justify-center rounded-full px-3.5 text-sm font-bold transition-colors md:min-h-10 md:rounded-none md:border-0 md:bg-transparent md:px-1 ${
      active
        ? "border border-ink bg-control text-ink md:underline md:decoration-accent md:decoration-2 md:underline-offset-6"
        : "border border-rule bg-surface text-muted hover:border-ink hover:text-ink md:hover:text-ink"
    }`;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3 py-5 sm:py-8 md:flex-nowrap md:gap-x-6">
      <a
        href={getPathname({ locale, href: "/" })}
        className="order-1 flex shrink-0 items-center gap-1.5 text-base font-extrabold tracking-[-0.05em] whitespace-nowrap sm:gap-2 sm:text-xl md:text-2xl"
      >
        <SoundMark className="size-6 shrink-0 text-accent sm:size-8 md:size-9" />
        {t("brand")}
      </a>

      <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-3 md:order-3 md:gap-4">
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
              className="inline-flex min-h-11 items-center px-2 text-muted hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-accent aria-[current]:decoration-2 aria-[current]:underline-offset-6"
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
        className="order-3 flex w-full items-center gap-2 border-t border-rule pt-3 md:order-2 md:ml-auto md:w-auto md:gap-5 md:border-t-0 md:pt-0"
      >
        <Link
          href="/artists"
          aria-current={path === "/artists" || path === "/artists/[slug]" ? "page" : undefined}
          className={`flex-1 md:flex-initial ${navLinkClass(path === "/artists" || path === "/artists/[slug]")}`}
        >
          {t("browse")}
        </Link>
        <Link
          href="/my-bookings"
          aria-current={path === "/my-bookings" ? "page" : undefined}
          className={`flex-1 md:flex-initial ${navLinkClass(path === "/my-bookings")}`}
        >
          {t("myBookings")}
        </Link>
      </nav>
    </header>
  );
}
