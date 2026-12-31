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

  const isPortal = path === "/login" || path === "/verify" || path.startsWith("/dashboard");

  const navLinkClass =
    "inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-sm font-bold text-muted transition-colors hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-accent aria-[current]:decoration-2 aria-[current]:underline-offset-6";

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-4 sm:pt-6 lg:pb-6 lg:flex-nowrap lg:gap-x-6">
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
        className="order-3 flex w-full items-center justify-between gap-2 border-b border-rule sm:justify-start sm:gap-6 lg:order-2 lg:ml-auto lg:w-auto lg:border-0"
      >
        <Link
          href="/artists"
          aria-current={path === "/artists" || path === "/artists/[slug]" ? "page" : undefined}
          className={navLinkClass}
        >
          {t("browse")}
        </Link>
        <Link
          href="/my-bookings"
          aria-current={path === "/my-bookings" ? "page" : undefined}
          className={navLinkClass}
        >
          {t("myBookings")}
        </Link>
        <Link
          href={signedIn ? "/dashboard" : "/login"}
          aria-current={isPortal ? "page" : undefined}
          className={navLinkClass}
        >
          <span className="lg:hidden">{t(signedIn ? "dashboardShort" : "accessShort")}</span>
          <span className="hidden lg:inline">{t(signedIn ? "dashboard" : "access")}</span>
        </Link>
      </nav>
    </header>
  );
}
