"use client";
import { useEffect, useRef, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getPathname, useRouter } from "@/i18n/navigation";
import { artistTypes } from "@/artist-schema";
import type { Filters } from "@/search-schema";
import cities from "../../config/romanian-cities.json";

export type SearchProps = {
  genres: { key: string; label: string }[];
  limits: { min: string; max: string };
  filters?: Partial<Filters>;
  home?: boolean;
};

export function ArtistSearch({ genres, limits, filters = {}, home = false }: SearchProps) {
  const t = useTranslations("Search"),
    types = useTranslations("Types");
  const locale = useLocale(),
    router = useRouter();
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    // Keep the focused input intact while earlier requests resolve.
    function restore() {
      clearTimeout(timer.current);
      const query = new URLSearchParams(location.search);
      for (const name of ["q", "genre", "city", "date"]) {
        const field = form.current?.elements.namedItem(name);
        if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement)
          field.value = query.get(name) ?? "";
      }
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  useEffect(() => {
    // A clear-filters link keeps this component mounted across navigations.
    if (!filters.q && !filters.genre && !filters.city && !filters.date && !home) form.current?.reset();
  }, [filters.q, filters.genre, filters.city, filters.date, home]);
  function navigate(replace: boolean) {
    clearTimeout(timer.current);
    if (!form.current?.checkValidity()) return;
    const query: Record<string, string> = {};
    for (const [name, value] of new FormData(form.current))
      if (String(value).trim()) query[name] = String(value).trim();
    const url = { pathname: "/artists" as const, query };
    start(() => (replace ? router.replace(url, { scroll: false }) : router.push(url, { scroll: home })));
  }
  return (
    <form
      ref={form}
      role="search"
      className="finder"
      method="get"
      action={getPathname({ locale, href: "/artists" })}
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        navigate(false);
      }}
      onChange={() => {
        if (!home) {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => navigate(true), 280);
        }
      }}
    >
      <label>
        {t("query")}
        <input type="search" placeholder={t("example")} maxLength={100} name="q" defaultValue={filters.q} />
      </label>
      <label>
        {t("style")}
        <select name="genre" defaultValue={filters.genre}>
          <option value="">{t("any")}</option>
          <optgroup label={t("types")}>
            {artistTypes.map((key) => (
              <option key={key} value={`type-${key}`}>
                {types(key)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("genres")}>
            {genres.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <label>
        {t("city")}
        <input
          name="city"
          minLength={2}
          maxLength={80}
          list="cities"
          placeholder={t("town")}
          defaultValue={filters.city}
          autoComplete="off"
        />
      </label>
      <datalist id="cities">
        {cities.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <label>
        {t("date")}
        <input name="date" type="date" {...limits} defaultValue={filters.date} />
      </label>
      <button className="primary" type="submit">
        {t(pending ? "busy" : "go")} <span aria-hidden>→</span>
      </button>
    </form>
  );
}
