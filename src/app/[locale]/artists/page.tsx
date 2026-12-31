import { cookies } from "next/headers";
import { cache } from "react";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AgencyConcierge } from "@/components/agency-concierge";
import { ArtistCard } from "@/components/artist-card";
import { ArtistSearch } from "@/components/artist-search";
import { ShortlistBar } from "@/components/shortlist-bar";
import { Link, getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { areaName } from "@/regions";
import { cleanQuery, dateLimits, searchSchema, shortlistParam, parseShortlistSlugs } from "@/search-schema";
import { listGenresAndEventTypes, searchArtists } from "@/server/artist-search";
import { publicOrigin } from "@/server/config";
import { getDb } from "@/server/db";

const taxonomy = cache((locale: Locale) => listGenresAndEventTypes(getDb(), locale));

function alternates(locale: "ro" | "en", genre?: string, shortlist?: string) {
  const href = "/artists" as const;
  const query = shortlist ? `?shortlist=${encodeURIComponent(shortlist)}` : genre ? `?genre=${encodeURIComponent(genre)}` : "";
  const url = (value: "ro" | "en") =>
    new URL(`${getPathname({ locale: value, href })}${query}`, publicOrigin()).href;
  return { canonical: url(locale), languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } };
}

function genreKey(query: Awaited<PageProps<"/[locale]/artists">["searchParams"]>) {
  const value = query.genre;
  return typeof value === "string" && /^[a-z0-9-]+$/.test(value) ? value : undefined;
}

function NoticeIcon({ tone }: { tone: "alert" | "accent" | "neutral" }) {
  if (tone === "alert") {
    return (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4m0 4h.01" />
      </svg>
    );
  }
  if (tone === "accent") {
    return (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11Z" />
        <circle cx="12" cy="10" r="2.2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export async function generateMetadata({ params, searchParams }: PageProps<"/[locale]/artists">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const query = await searchParams;
  const genre = genreKey(query);
  const rawGenre = typeof query.genre === "string" && query.genre.length > 0;
  const artists = await taxonomy(locale);
  const known = Boolean(genre && artists.genres.some((item) => item.key === genre));
  const t = await getTranslations({ locale, namespace: "Catalogue" });
  const shortlist = shortlistParam.safeParse(query.shortlist).data;
  const sl = await getTranslations({locale, namespace: "Shortlist"});
  const title = shortlist ? sl("bannerTitle", { count: parseShortlistSlugs(shortlist).length }) : t("title");
  const description = shortlist ? sl("preview") : t("description");
  const paths = alternates(locale, known ? genre : undefined, shortlist);
  const ogParams = new URLSearchParams({ locale });
  if (shortlist) ogParams.set("shortlist", shortlist);
  const ogImage = new URL(`/api/v1/og?${ogParams}`, publicOrigin()).href;
  return {
    title,
    description,
    alternates: paths,
    openGraph: {
      title, description, type: "website", url: paths.canonical,
      images: [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
    ...(Object.keys(query).some((k) => k !== "genre") || (rawGenre && !known)
      ? { robots: { index: false, follow: true } }
      : {}),
  };
}

export default async function ArtistsPage({ params, searchParams }: PageProps<"/[locale]/artists">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const parsed = searchSchema.safeParse(cleanQuery({ ...raw, locale, limit: 12 }));
  const filters = parsed.success ? parsed.data : searchSchema.parse({ locale });
  const { q, genre, city, country, county, date, shortlist, page, limit } = filters;
  const area = { country, county };
  const destination = city || (county || (country && country !== "RO") ? areaName(area, locale) : "");
  const limits = dateLimits();
  const [{ genres }, result, t, c, sl, preferences] = await Promise.all([
    taxonomy(locale),
    searchArtists(getDb(), filters),
    getTranslations("Search"),
    getTranslations("Catalogue"),
    getTranslations("Shortlist"),
    cookies(),
  ]);
  const isTravelFallback = Boolean(
    parsed.success && result.items.length > 0 && result.hasOpen && destination && !result.hasLocal,
  );
  const conciergeProps = {
    defaultDate: date ?? "",
    defaultLocation: destination,
    whatsappPhone: process.env.AGENCY_WHATSAPP_PHONE ?? null,
    turnstileSiteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
    dateLimits: limits,
  };
  const href = (targetPage: number) => ({
    pathname: "/artists" as const,
    query: {
      ...(q ? { q } : {}),
      ...(genre ? { genre } : {}),
      ...(city ? { city } : {}),
      ...(country ? { country } : {}),
      ...(county ? { county } : {}),
      ...(date ? { date } : {}),
      ...(shortlist ? { shortlist } : {}),
      page: targetPage,
    },
  });

  return (
    <>
      <h1 className="public-title mb-6 sm:mb-8">
        {c("title")}
        <span className="text-accent">.</span>
      </h1>
      <ArtistSearch
        genres={genres}
        filters={filters}
        limits={limits}
        results={{
          grid: preferences.get("artist-view")?.value === "grid",
          count: result.total,
          filtered: Object.keys(raw).length > 0,
          badge: isTravelFallback ? t("travelSuggestionsBadge") : undefined,
        }}
      />

      {shortlist && parsed.success && (
        <div role="status" className="search-callout mb-7" data-tone="accent">
          <div className="min-w-0">
            <p className="text-base font-bold tracking-tight text-ink">
              {sl("bannerTitle", { count: result.total })}
            </p>
            <p className="mt-1 text-sm text-muted">{sl("bannerHint")}</p>
          </div>
          <Link className="secondary shrink-0 text-center text-sm" href="/artists">
            {sl("showAll")}
          </Link>
        </div>
      )}

      {!parsed.success ? (
        <div role="alert" className="search-callout mb-7" data-tone="alert">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="search-callout-icon" data-tone="alert">
              <NoticeIcon tone="alert" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold tracking-tight text-ink">{t("invalidTitle")}</p>
              <p className="mt-1 text-sm text-muted">{t("invalid")}</p>
            </div>
          </div>
          <Link className="secondary shrink-0 text-center text-sm" href="/artists">
            {t("reset")}
          </Link>
        </div>
      ) : !result.items.length ? (
        <div
          role="status"
          className="mb-7 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-rule bg-surface px-6 py-12 text-center"
        >
          <span className="grid size-12 place-items-center rounded-2xl bg-control text-muted">
            <NoticeIcon tone="neutral" />
          </span>
          <h2 className="mt-4 text-xl font-bold tracking-tight">{t("emptyTitle")}</h2>
          <p className="mt-1.5 max-w-md text-sm text-muted">{c("empty")}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Link className="secondary inline-flex text-sm" href="/artists">
              {t("reset")}
            </Link>
            <AgencyConcierge
              {...conciergeProps}
              buttonClassName="primary inline-flex min-h-11 items-center gap-1.5 text-sm"
            />
          </div>
        </div>
      ) : !result.hasOpen ? (
        <div role="status" className="search-callout mb-7" data-tone="accent">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="search-callout-icon" data-tone="accent">
              <NoticeIcon tone="accent" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold tracking-tight text-ink">{t("closedTitle")}</p>
              <p className="mt-1 text-sm text-muted">{t("closed")}</p>
            </div>
          </div>
          <AgencyConcierge {...conciergeProps} buttonClassName="primary shrink-0 inline-flex min-h-11 items-center gap-1.5 text-sm" />
        </div>
      ) : destination && !result.hasLocal ? (
        <div role="status" className="search-callout mb-7" data-tone="accent">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="search-callout-icon" data-tone="accent">
              <NoticeIcon tone="accent" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold tracking-tight text-ink">
                {t("otherTitle", { city: destination })}
              </p>
              <p className="mt-1 text-sm text-muted">{t("other", { city: destination })}</p>
            </div>
          </div>
          <AgencyConcierge {...conciergeProps} />
        </div>
      ) : null}

      <div className="roster">
        {result.items.map((artist, index) => (
          <ArtistCard key={artist.slug} artist={artist} city={city} area={area} eager={index === 0} />
        ))}
      </div>
      {(page > 1 || result.total > page * limit) && (
        <div className="mt-10 flex justify-between gap-3">
          {page > 1 && (
            <Link className="secondary" href={href(page - 1)}>
              {t("prev")}
            </Link>
          )}
          {result.total > page * limit && (
            <Link className="secondary" href={href(page + 1)}>
              {t("next")}
            </Link>
          )}
        </div>
      )}
      <ShortlistBar preserveQuery={{ date, country, county, city }} />
    </>
  );
}
