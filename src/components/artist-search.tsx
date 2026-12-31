"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { artistTypes } from "@/artist-schema";
import { getPathname, Link, useRouter } from "@/i18n/navigation";
import { countryOptions, regionsIn } from "@/regions";
import type { Filters } from "@/search-schema";
import { DatePicker } from "./ui/date-picker";
import { SearchableSelect } from "./ui/searchable-select";

export type SearchProps = {
  genres: { key: string; label: string }[];
  limits: { min: string; max: string };
  filters?: Partial<Filters>;
  home?: boolean;
  results?: { grid: boolean; count: number; filtered: boolean; badge?: string };
};

function values(filters: Partial<Filters>) {
  return {
    q: filters.q ?? "",
    genre: filters.genre ?? "",
    country: filters.country ?? "RO",
    county: filters.county ?? "",
    date: filters.date ?? "",
  };
}

export function ArtistSearch({ genres, limits, filters = {}, home = false, results }: SearchProps) {
  const t = useTranslations("Search");
  const types = useTranslations("Types");
  const locale = useLocale();
  const router = useRouter();
  const [grid, setGrid] = useState(results?.grid ?? false);
  const [pending, start] = useTransition();
  const [fields, setFields] = useState(() => values(filters));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const form = useRef<HTMLFormElement>(null);

  const countries = useMemo(() => countryOptions(locale), [locale]);
  const regions = useMemo(() => {
    const collator = new Intl.Collator(locale);
    return regionsIn(fields.country)
      .map((value) => ({
        value,
        label: value === "București" && locale === "en" ? "Bucharest" : value,
      }))
      .sort((a, b) => collator.compare(a.label, b.label));
  }, [fields.country, locale]);
  const domestic = fields.country === "RO";

  useEffect(() => {
    function restore() {
      clearTimeout(timer.current);
      setFields(values(Object.fromEntries(new URLSearchParams(location.search))));
    }
    window.addEventListener("popstate", restore);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("popstate", restore);
    };
  }, []);

  function navigate(next: typeof fields, replace: boolean) {
    clearTimeout(timer.current);
    if (!form.current?.checkValidity()) return;
    const query: Record<string, string> = {};
    for (const [name, value] of Object.entries(next)) {
      if (name === "country" && value === "RO" && !next.county) continue;
      if (value.trim()) query[name] = value.trim();
    }
    const url = { pathname: "/artists" as const, query };
    start(() => (replace ? router.replace(url, { scroll: false }) : router.push(url, { scroll: home })));
  }

  function change(patch: Partial<typeof fields>, immediate = false) {
    const next = { ...fields, ...patch };
    setFields(next);
    if (!home) {
      clearTimeout(timer.current);
      if (immediate) {
        navigate(next, true);
      } else {
        timer.current = setTimeout(() => navigate(next, true), 280);
      }
    }
  }

  return (
    <>
      <form
        ref={form}
        role="search"
        className="finder"
        method="get"
        action={getPathname({ locale, href: "/artists" })}
        aria-busy={pending}
        onSubmit={(e) => {
          e.preventDefault();
          navigate(fields, false);
        }}
      >
        <label className="finder-field finder-name">
          <span className="finder-label">{t("query")}</span>
          <input
            type="search"
            placeholder={t("example")}
            maxLength={100}
            name="q"
            value={fields.q}
            onChange={(e) => change({ q: e.target.value })}
          />
        </label>

        <SearchableSelect
          label={t("style")}
          value={fields.genre}
          searchable
          searchPlaceholder={t("searchOption")}
          emptyText={t("noOptionMatch")}
          onChange={(genre) => change({ genre }, true)}
          groups={[
            { options: [{ value: "", label: t("any") }] },
            {
              title: t("types"),
              options: artistTypes.map((key) => ({ value: `type-${key}`, label: types(key) })),
            },
            { title: t("genres"), options: genres.map((g) => ({ value: g.key, label: g.label })) },
          ]}
        />

        <SearchableSelect
          label={t("country")}
          value={fields.country}
          searchable
          searchPlaceholder={t("searchCountry")}
          emptyText={t("noOptionMatch")}
          groups={[{ options: countries }]}
          onChange={(country) => change({ country, county: "" }, true)}
        />

        <SearchableSelect
          label={t(domestic ? "county" : "region")}
          value={fields.county}
          searchable
          searchPlaceholder={t("searchRegion")}
          emptyText={t("noOptionMatch")}
          groups={[
            { options: [{ value: "", label: t(domestic ? "allCounties" : "allRegions") }, ...regions] },
          ]}
          onChange={(county) => change({ county }, true)}
        />

        <DatePicker
          variant="finder"
          name="date"
          label={t("date")}
          value={fields.date}
          min={limits.min}
          max={limits.max}
          placeholder={t("pickDate")}
          clearLabel={t("clearDate")}
          nextSaturdayLabel={t("nextSaturday")}
          onChange={(date) => change({ date }, true)}
        />

        <button className="primary finder-submit" type="submit">
          {t(pending ? "busy" : "go")} <span aria-hidden="true">→</span>
        </button>
      </form>

      {results && (
        <div data-artist-view={grid ? "grid" : "list"}
          className="my-4 flex min-h-11 flex-wrap items-center gap-2 md:my-6">
          <div className="mr-auto flex flex-wrap items-center gap-2.5">
            <h2 aria-live="polite" className="text-lg font-bold tracking-tight">
              {t("count", { count: results.count })}
            </h2>
            {results.badge && (
              <span className="inline-flex items-center rounded-full border border-accent/35 bg-[color-mix(in_srgb,var(--color-accent)_10%,var(--color-surface))] px-3 py-0.5 text-xs font-semibold text-ink">
                {results.badge}
              </span>
            )}
          </div>
          {results.filtered && (
            <Link
              className="text-link inline-flex min-h-11 items-center text-sm"
              href="/artists"
              scroll={false}
              onNavigate={() => {
                clearTimeout(timer.current);
                setFields(values({}));
              }}
            >
              {t("reset")}
            </Link>
          )}
          {results.count > 0 && (
            <div role="group" aria-label={t("layout")} className="flex rounded-xl bg-control p-0.5 md:hidden">
              {(["list", "grid"] as const).map(view => (
                <button
                  key={view}
                  type="button"
                  aria-label={t(view)}
                  title={t(view)}
                  aria-pressed={grid === (view === "grid")}
                  className="grid size-11 cursor-pointer place-items-center rounded-[10px] text-muted hover:text-ink aria-pressed:bg-ink aria-pressed:text-paper"
                  onClick={() => {
                    setGrid(view === "grid");
                    try {
                      document.cookie = `artist-view=${view}; Path=/; Max-Age=31536000; SameSite=Lax`;
                    } catch {
                      // Keep the in-page choice when browser storage is disabled.
                    }
                  }}
                >
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    {view === "grid" ? (
                      <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
                    ) : (
                      <path d="M3 4h18v6H3zM3 14h18v6H3z" />
                    )}
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
