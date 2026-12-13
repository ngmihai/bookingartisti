import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { createNavigation } from "next-intl/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Record, SoundMark } from "@/components/record";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { routing } from "@/i18n/routing";

const { getPathname } = createNavigation(routing);

export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("Home");
  const language = await getTranslations("Language");
  const format = await getFormatter();

  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-4 py-6 sm:py-9">
        <div className="flex items-center gap-2 text-lg font-extrabold tracking-[-0.05em] sm:text-2xl">
          <SoundMark className="size-7 text-accent sm:size-9" />
          {t("brand")}
        </div>
        <div className="flex items-center gap-3 sm:gap-6">
          <nav aria-label={language("label")} className="flex items-center gap-3 text-sm font-bold sm:gap-4">
            {routing.locales.map((option) => (
              <a
                key={option}
                href={getPathname({ locale: option, href: "/" })}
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
          <ThemeSwitcher />
        </div>
      </header>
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
      <footer className="flex items-center justify-between border-t border-rule py-6 text-sm font-medium text-muted sm:py-8">
        <span>{t("copyright", { year: format.dateTime(new Date(), { year: "numeric" }) })}</span>
        <span className="flex items-center gap-2">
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
