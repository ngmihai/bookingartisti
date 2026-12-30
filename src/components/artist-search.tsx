"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import * as Select from "@radix-ui/react-select";
import { useLocale, useTranslations } from "next-intl";
import { getPathname, Link, useRouter } from "@/i18n/navigation";
import { artistTypes } from "@/artist-schema";
import type { Filters } from "@/search-schema";
import { countryOptions, regionsIn } from "@/regions";

export type SearchProps = {
  genres: { key: string; label: string }[];
  limits: { min: string; max: string };
  filters?: Partial<Filters>;
  home?: boolean;
  results?: { count: number; filtered: boolean };
};

type Option = { value: string; label: string };
type Group = { title?: string; options: Option[] };

function Chevron() {
  return (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="m3 6 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Choice({
  label,
  value,
  groups,
  onChange,
}: {
  label: string;
  value: string;
  groups: Group[];
  onChange: (value: string) => void;
}) {
  const selected = groups.flatMap((group) => group.options).find((item) => item.value === value);
  return (
    <Select.Root value={value || "*"} onValueChange={(next) => onChange(next === "*" ? "" : next)}>
      <Select.Trigger className="finder-field finder-choice" aria-label={label}>
        <span className="finder-label">{label}</span>
        <span className="finder-value">
          <Select.Value>{selected?.label ?? groups[0].options[0].label}</Select.Value>
          <Select.Icon>
            <Chevron />
          </Select.Icon>
        </span>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={8}
          collisionPadding={12}
          align="start"
          className="finder-menu"
        >
          <Select.ScrollUpButton className="finder-scroll">
            <Chevron />
          </Select.ScrollUpButton>
          <Select.Viewport>
            {groups.map(({ title, options }) => (
              <Select.Group key={title ?? "options"}>
                {title && <Select.Label className="finder-heading">{title}</Select.Label>}
                {options.map((option) => (
                  <Select.Item key={option.value} value={option.value || "*"} className="finder-option">
                    <Select.ItemText>{option.label}</Select.ItemText>
                    <Select.ItemIndicator aria-hidden>✓</Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Group>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="finder-scroll">
            <Chevron />
          </Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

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
  const t = useTranslations("Search"),
    types = useTranslations("Types");
  const locale = useLocale(),
    router = useRouter();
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

  function change(patch: Partial<typeof fields>) {
    const next = { ...fields, ...patch };
    setFields(next);
    if (!home) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => navigate(next, true), 280);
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
        <label className="finder-field">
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
        <Choice
          label={t("style")}
          value={fields.genre}
          onChange={(genre) => change({ genre })}
          groups={[
            { options: [{ value: "", label: t("any") }] },
            {
              title: t("types"),
              options: artistTypes.map((key) => ({ value: `type-${key}`, label: types(key) })),
            },
            { title: t("genres"), options: genres.map((g) => ({ value: g.key, label: g.label })) },
          ]}
        />
        <Choice
          label={t("country")}
          value={fields.country}
          groups={[{ options: countries }]}
          onChange={(country) => change({ country, county: "" })}
        />
        <Choice
          label={t(domestic ? "county" : "region")}
          value={fields.county}
          groups={[
            { options: [{ value: "", label: t(domestic ? "allCounties" : "allRegions") }, ...regions] },
          ]}
          onChange={(county) => change({ county })}
        />
        <label className="finder-field">
          <span className="finder-label">{t("date")}</span>
          <input
            name="date"
            type="date"
            {...limits}
            value={fields.date}
            onChange={(e) => change({ date: e.target.value })}
          />
        </label>
        <button className="primary" type="submit">
          {t(pending ? "busy" : "go")} <span aria-hidden>→</span>
        </button>
      </form>
      {results && (
        <div className="my-7 flex min-h-11 items-center justify-between gap-2">
          <h2 aria-live="polite" className="text-lg font-bold">
            {t("count", { count: results.count })}
          </h2>
          {results.filtered && (
            <Link
              className="text-link inline-flex min-h-11 items-center"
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
        </div>
      )}
    </>
  );
}
