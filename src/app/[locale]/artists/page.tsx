import { cache } from "react";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArtistAvatar } from "@/components/artist-photo";
import { getPathname, Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { listPublicArtists } from "@/server/catalogue";
import { publicOrigin } from "@/server/config";
import { getDb } from "@/server/db";

const getPublicArtists = cache((locale: Locale) => listPublicArtists(getDb(), locale));

function alternates(locale: "ro" | "en", genre?: string) {
  const href = "/artists" as const;
  const query = genre ? `?genre=${encodeURIComponent(genre)}` : "";
  const url = (value: "ro" | "en") => new URL(`${getPathname({ locale: value, href })}${query}`, publicOrigin()).href;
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
  const artists = await getPublicArtists(locale);
  const known = Boolean(genre && artists.some((artist) => artist.genres.some((item) => item.key === genre)));
  const t = await getTranslations({ locale, namespace: "Catalogue" });
  return {
    title: t("title"),
    description: t("description"),
    alternates: alternates(locale, known ? genre : undefined),
    ...(rawGenre && !known ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function ArtistsPage({ params, searchParams }: PageProps<"/[locale]/artists">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const genre = genreKey(await searchParams);
  const t = await getTranslations("Catalogue");
  const artists = await getPublicArtists(locale);
  const genres = new Map<string, string>();
  for (const artist of artists) for (const item of artist.genres) genres.set(item.key, item.label);
  const filtered = genre ? artists.filter((artist) => artist.genres.some((item) => item.key === genre)) : artists;

  return (
    <>
      <h1 className="public-title">{t("title")}<span className="text-accent">.</span></h1>
      <p className="mt-4 max-w-xl text-muted">{t("description")}</p>
      <nav aria-label={t("allGenres")} className="mt-8 flex flex-wrap gap-2">
        <Link className="genre" href="/artists" aria-current={genre ? undefined : "page"}>{t("allGenres")}</Link>
        {[...genres].map(([key, label]) => (
          <Link key={key} className="genre" href={{ pathname: "/artists", query: { genre: key } }}
            aria-current={genre === key ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {filtered.length === 0 && <p className="mt-10 text-muted">{t("empty")}</p>}
      <ul className="mt-8 grid gap-5 sm:grid-cols-2">
        {filtered.map((artist) => {
          const summary = artist.tagline || artist.bio;
          return (
            <li key={artist.id}>
              <Link className="artist-card" href={{ pathname: "/artists/[slug]", params: { slug: artist.slug } }}>
                <ArtistAvatar photoId={artist.photoId} alt={artist.altText} displayName={artist.displayName}
                  size={96} className="size-16 shrink-0 rounded-xl object-cover sm:size-24"
                  monogramClassName="monogram size-16 text-2xl sm:size-24 sm:text-3xl" />
                <span className="min-w-0">
                  <strong className="block text-2xl tracking-tight">{artist.displayName}</strong>
                  {artist.baseCity && <span className="mt-1 block text-muted">{t("based", { city: artist.baseCity })}</span>}
                  {summary && <span className="mt-3 line-clamp-3 block text-pretty">{summary}</span>}
                  {artist.genres.length > 0 && (
                    <span className="mt-3 flex flex-wrap gap-2">{artist.genres.map((item) => (
                      <span key={item.key} className="genre">{item.label}</span>
                    ))}</span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
