"use client";

import { useLocale, useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { getPathname, Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SoundMark } from "./record";
import { ThemeSwitcher } from "./theme-switcher";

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
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-4 py-6 sm:py-9">
      <a href={getPathname({ locale, href: "/" })}
        className="flex items-center gap-2 text-lg font-extrabold tracking-[-0.05em] sm:text-2xl">
        <SoundMark className="size-7 text-accent sm:size-9" />
        {t("brand")}
      </a>
      <div className="flex items-center gap-3 sm:gap-6">
        <Link href="/artists" className="py-3 text-sm font-bold">{t("browse")}</Link>
        <nav aria-label={language("label")} className="flex items-center gap-3 text-sm font-bold sm:gap-4">
          {routing.locales.map((option) => (
            <a
              key={option}
              href={localized(option)}
              onClick={(event) => {
                const url = new URL(event.currentTarget.href);
                url.search = window.location.search;
                if (path === "/verify" || path === "/booking/action") url.hash = window.location.hash;
                event.currentTarget.href = `${url.pathname}${url.search}${url.hash}`;
              }}
              lang={option}
              hrefLang={option}
              aria-label={language(option)}
              aria-current={option === locale ? "page" : undefined}
              className="py-3 text-muted hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-accent aria-[current]:decoration-2 aria-[current]:underline-offset-6"
            >
              {language(`${option}Short`)}
            </a>
          ))}
        </nav>
        <span className="hidden h-5 border-l border-rule sm:block" />
        <ThemeSwitcher signedIn={signedIn} />
      </div>
    </header>
  );
}
