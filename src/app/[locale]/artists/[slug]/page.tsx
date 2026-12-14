import { cache } from "react";
import { notFound } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArtistAvatar } from "@/components/artist-photo";
import { AvailabilityCalendar } from "@/components/availability-calendar";
import { getPathname, Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { listEventTypes } from "@/server/booking/queries";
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
  const [calendar, eventTypes] = await Promise.all([
    loadPublicMonth(getDb(), slug, month.toString()),
    listEventTypes(getDb(), locale),
  ]);
  if (!calendar) notFound();
  const t = await getTranslations("Catalogue");
  const links = await getTranslations("Portal");
  const previousMonth = month.equals(current) ? null : month.subtract({ months: 1 }).toString();
  const nextMonth = current.until(month, { largestUnit: "months" }).months >= 12 ? null : month.add({ months: 1 }).toString();

  return (
    <>
      <Link className="text-link inline-flex min-h-11 items-center gap-1.5 text-muted hover:text-ink" href="/artists">
        <span aria-hidden="true">←</span> {t("title")}
      </Link>
      <header className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        <ArtistAvatar photoId={artist.photoId} alt={artist.altText} displayName={artist.displayName}
          size={128} className="size-24 shrink-0 rounded-2xl object-cover sm:size-32"
          monogramClassName="monogram size-24 text-4xl sm:size-32 sm:text-5xl" />
        <div className="min-w-0">
          <h1 className="public-title">{artist.displayName}<span className="text-accent">.</span></h1>
          {artist.tagline && <p className="mt-3 text-lg font-medium text-pretty">{artist.tagline}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {artist.baseCity && <span className="text-muted">{t("based", { city: artist.baseCity })}</span>}
            {artist.genres.length > 0 && (
              <ul className="flex flex-wrap gap-2" aria-label={links("genres")}>
                {artist.genres.map((genre) => <li key={genre.key} className="genre">{genre.label}</li>)}
              </ul>
            )}
          </div>
        </div>
      </header>
      {(artist.bio || artist.links.length > 0) && (
        <div className="mt-8 max-w-2xl">
          {artist.bio && <p className="text-lg leading-relaxed text-pretty">{artist.bio}</p>}
          {artist.links.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
              {artist.links.map((link) => (
                <li key={link.id}>
                  <a className="text-link" href={link.url} target="_blank" rel="noopener noreferrer">
                    {link.kind === "other" ? link.url : links(link.kind)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="mt-12 border-t border-rule pt-10 sm:mt-14">
        <AvailabilityCalendar
          slug={slug}
          artistName={artist.displayName}
          month={calendar.month}
          today={calendar.today}
          leadingDays={calendar.leadingDays}
          days={calendar.days}
          trailingDays={calendar.trailingDays}
          stepMinutes={calendar.slotStepMinutes}
          minMinutes={calendar.minGigMinutes}
          previousMonth={previousMonth}
          nextMonth={nextMonth}
          eventTypes={eventTypes}
          waitlistEnabled={calendar.waitlistEnabled}
          turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""}
        />
      </div>
    </>
  );
}
