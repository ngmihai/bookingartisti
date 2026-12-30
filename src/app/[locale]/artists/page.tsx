import { cache } from "react";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArtistSearch } from "@/components/artist-search";
import { ArtistCard } from "@/components/artist-card";
import { areaName } from "@/regions";
import { searchSchema, cleanQuery, dateLimits } from "@/search-schema";
import { getPathname, Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { searchArtists, listGenresAndEventTypes } from "@/server/artist-search";
import { publicOrigin } from "@/server/config";
import { getDb } from "@/server/db";

const taxonomy = cache((locale: Locale) => listGenresAndEventTypes(getDb(), locale));

function alternates(locale: "ro" | "en", genre?: string) {
  const href = "/artists" as const;
  const query = genre ? `?genre=${encodeURIComponent(genre)}` : "";
  const url = (value: "ro" | "en") =>
    new URL(`${getPathname({ locale: value, href })}${query}`, publicOrigin()).href;
  return { canonical: url(locale), languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } };
}

function genreKey(query: Awaited<PageProps<"/[locale]/artists">["searchParams"]>) {
  const value = query.genre;
  return typeof value === "string" && /^[a-z0-9-]+$/.test(value) ? value : undefined;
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
  return {
    title: t("title"),
    description: t("description"),
    alternates: alternates(locale, known ? genre : undefined),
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
  const { q, genre, city, country, county, date, page, limit } = filters;
  const area = { country, county };
  const destination = city || (county || (country && country !== "RO") ? areaName(area, locale) : "");
  const [{ genres }, result, t, c] = await Promise.all([
    taxonomy(locale),
    searchArtists(getDb(), filters),
    getTranslations("Search"),
    getTranslations("Catalogue"),
  ]);
  const href = (page: number) => ({
    pathname: "/artists" as const,
    query: {
      ...(q ? { q } : {}),
      ...(genre ? { genre } : {}),
      ...(city ? { city } : {}),
      ...(country ? { country } : {}),
      ...(county ? { county } : {}),
      ...(date ? { date } : {}),
      page,
    },
  });
  return (
    <>
      <h1 className="public-title mb-8 mt-6">
        {c("title")}
        <span className="text-accent">.</span>
      </h1>
      <ArtistSearch
        genres={genres}
        filters={filters}
        limits={dateLimits()}
        results={{ count: result.total, filtered: Object.keys(raw).length > 0 }}
      />
      {!parsed.success ? (
        <p role="alert">{t("invalid")}</p>
      ) : !result.items.length ? (
        <p>{c("empty")}</p>
      ) : !result.hasOpen ? (
        <p className="mb-6">{t("closed")}</p>
      ) : destination && !result.hasLocal ? (
        <p className="mb-6">{t("other", { city: destination })}</p>
      ) : null}
      <div className="roster">
        {result.items.map((artist) => (
          <ArtistCard key={artist.slug} artist={artist} city={city} area={area} />
        ))}
      </div>
      <div className="mt-10 flex justify-between">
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
    </>
  );
}
