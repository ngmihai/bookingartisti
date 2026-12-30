import {Gallery} from "@/components/gallery";
import {areaSchema,searchDate,destination,filterKey} from "@/search-schema";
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
  const query=await searchParams;
  const initialDate=searchDate.safeParse(query.date).data;
  const initialCity=destination.safeParse(query.city).data;
  const area = initialCity ? undefined : areaSchema.safeParse(query).data;
  const eventType=filterKey.safeParse(query.eventType).data;
  const requested = initialDate?.slice(0,7)??query.month;
  let month = current;
  if (typeof requested === "string") {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(requested)) notFound();
    const parsed = Temporal.PlainYearMonth.from(requested);
    const ahead = current.until(parsed, { largestUnit: "months" }).months;
    if (ahead < 0 || ahead > 12) notFound();
    month = parsed;
  }
  const [calendar, eventTypes] = await Promise.all([
    loadPublicMonth(getDb(), slug, month.toString(),undefined,initialCity),
    listEventTypes(getDb(), locale),
  ]);
  if (!calendar) notFound();
  const t = await getTranslations("Catalogue");
  const types=await getTranslations("Types");
  const links = await getTranslations("Portal");
  const previousMonth = month.equals(current) ? null : month.subtract({ months: 1 }).toString();
  const nextMonth = current.until(month, { largestUnit: "months" }).months >= 12 ? null : month.add({ months: 1 }).toString();

  return (
    <>
      <Link className="text-link hidden min-h-11 items-center gap-1.5 text-muted hover:text-ink md:inline-flex" href="/artists">
        <span aria-hidden="true">←</span> {t("title")}
      </Link>
      <header className="mt-3 grid items-center gap-6 sm:mt-6 sm:grid-cols-[40%_1fr] sm:gap-10">
        <ArtistAvatar photoId={artist.photoId} alt={artist.altText} displayName={artist.displayName}
          size={960} className="aspect-[5/4] max-h-[48svh] w-full rounded-2xl object-cover"
          monogramClassName="cover-art aspect-[5/4] w-full" />
        <div className="min-w-0">
          <h1 className="text-3xl font-bold leading-[0.98] tracking-[-0.045em] break-words sm:text-5xl lg:text-6xl">
            {artist.displayName}<span className="text-accent">.</span>
          </h1>
          {artist.tagline && <p className="mt-1.5 text-sm font-medium text-pretty sm:mt-3 sm:text-lg">{artist.tagline}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm sm:mt-3 sm:gap-x-4 sm:text-base">
            {artist.artistType&&<strong>{types(artist.artistType)}</strong>}
            {artist.baseCity && <span className="text-muted">{t("based", { city: artist.baseCity })}</span>}
            {artist.genres.length > 0 && (
              <ul className="flex flex-wrap gap-1.5 sm:gap-2" aria-label={links("genres")}>
                {artist.genres.map((genre) => (
                  <li key={genre.key} className="genre min-h-8 px-2.5 py-1 text-xs sm:min-h-10 sm:px-3.5 sm:py-1.5 sm:text-sm">
                    {genre.label}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <a className="primary mt-6 inline-flex" href="#availability">{t("sectionTitle")} ↓</a>
        </div>
      </header>
      <Gallery photos={artist.gallery} name={artist.displayName}/>
      {(artist.bio || artist.links.length > 0) && (
        <div className="mt-4 max-w-2xl sm:mt-7">
          {artist.bio && <p className="text-base leading-relaxed text-pretty sm:text-lg">{artist.bio}</p>}
          {artist.links.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 sm:mt-4">
              {artist.links.slice(0,3).map((link) => (
                <li key={link.id}>
                  <a className="text-link inline-flex min-h-11 items-center" href={link.url} target="_blank" rel="noopener noreferrer">
                    {link.kind === "other" ? link.url : links(link.kind)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div id="availability" className="mt-6 border-t border-rule pt-6 sm:mt-10 sm:pt-8">
        <AvailabilityCalendar
          slug={slug} area={area} initialDate={initialDate} initialCity={initialCity} initialEvent={eventType} inquiryHours={calendar.inquiryHours}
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
