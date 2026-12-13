import { cache } from "react";
import { notFound } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArtistAvatar } from "@/components/artist-photo";
import { AvailabilityCalendar } from "@/components/availability-calendar";
import { getPathname, Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { loadPublicMonth, loadPublicProfile } from "@/server/catalogue";
import { publicOrigin } from "@/server/config";
import { getDb } from "@/server/db";

const getPublicArtist = cache((slug: string, locale: Locale) => loadPublicProfile(getDb(), slug, locale));

export async function generateMetadata({ params }: PageProps<"/[locale]/artists/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const artist = await getPublicArtist(slug, locale);
  if (!artist) notFound();
  const t = await getTranslations({ locale, namespace: "Catalogue" });
  const href = { pathname: "/artists/[slug]", params: { slug } } as const;
  const url = (value: "ro" | "en") => new URL(getPathname({ locale: value, href }), publicOrigin()).href;
  const title = artist.seoTitle || t("profileTitle", { name: artist.displayName });
  const description = artist.seoDescription || artist.tagline || artist.bio || t("description");
  return {
    title,
    description,
    alternates: { canonical: url(locale), languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } },
    openGraph: { title, description, type: "profile" },
  };
}

export default async function ArtistPage({ params, searchParams }: PageProps<"/[locale]/artists/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const artist = await getPublicArtist(slug, locale);
  if (!artist) notFound();
  const current = Temporal.Now.plainDateISO("Europe/Bucharest").toPlainYearMonth();
  const requested = (await searchParams).month;
  let month = current;
  if (typeof requested === "string") {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(requested)) notFound();
    const parsed = Temporal.PlainYearMonth.from(requested);
    const ahead = current.until(parsed, { largestUnit: "months" }).months;
    if (ahead < 0 || ahead > 12) notFound();
    month = parsed;
  }
  const calendar = await loadPublicMonth(getDb(), slug, month.toString());
  if (!calendar) notFound();
  const t = await getTranslations("Catalogue");
  const links = await getTranslations("Portal");
  const previousMonth = month.equals(current) ? null : month.subtract({ months: 1 }).toString();
  const nextMonth = current.until(month, { largestUnit: "months" }).months >= 12 ? null : month.add({ months: 1 }).toString();

  return (
    <>
      <Link className="text-link" href="/artists">← {t("title")}</Link>
      <header className="mt-6 flex flex-wrap items-start gap-5">
        <ArtistAvatar photoId={artist.photoId} alt={artist.altText} displayName={artist.displayName}
          size={128} className="size-32 shrink-0 rounded-2xl object-cover" monogramClassName="monogram size-32 text-5xl" />
        <div className="min-w-0">
          <h1 className="public-title">{artist.displayName}<span className="text-accent">.</span></h1>
          {artist.tagline && <p className="mt-3 text-lg font-medium text-pretty">{artist.tagline}</p>}
          {artist.baseCity && <p className="mt-2 text-muted">{t("based", { city: artist.baseCity })}</p>}
          {artist.genres.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {artist.genres.map((genre) => <li key={genre.key} className="genre">{genre.label}</li>)}
            </ul>
          )}
        </div>
      </header>
      {artist.bio && <p className="mt-8 max-w-2xl text-lg text-pretty">{artist.bio}</p>}
      {artist.links.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-4">
          {artist.links.map((link) => (
            <li key={link.id}>
              <a className="text-link" href={link.url} target="_blank" rel="noopener noreferrer">
                {link.kind === "other" ? link.url : links(link.kind)}
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-12">
        <AvailabilityCalendar
          slug={slug}
          month={calendar.month}
          today={calendar.today}
          days={calendar.days}
          stepMinutes={calendar.slotStepMinutes}
          minMinutes={calendar.minGigMinutes}
          previousMonth={previousMonth}
          nextMonth={nextMonth}
        />
      </div>
    </>
  );
}
