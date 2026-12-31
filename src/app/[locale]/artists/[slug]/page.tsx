import { Gallery } from "@/components/gallery";
import { PreviewPlayer } from "@/components/preview-player";
import { ShareControl } from "@/components/share-control";
import { ShortlistButton } from "@/components/shortlist-bar";
import { SocialIcon } from "@/components/social-icons";
import { areaSchema, searchDate, destination, filterKey } from "@/search-schema";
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
  const origin = publicOrigin();
  const url = (value: "ro" | "en") => new URL(getPathname({ locale: value, href }), origin).href;
  const title = artist.seoTitle || t("profileTitle", { name: artist.displayName });
  const description = artist.seoDescription || artist.tagline || artist.bio || t("description");
  const ogImage = new URL(`/api/v1/og?slug=${encodeURIComponent(slug)}&locale=${locale}`, origin).href;
  return {
    title,
    description,
    alternates: { canonical: url(locale), languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") } },
    openGraph: {
      title,
      description,
      type: "profile",
      url: url(locale),
      images: [{ url: ogImage, width: 1200, height: 630, alt: artist.displayName }],
    },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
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
  const share = await getTranslations("Share");
  const previousMonth = month.equals(current) ? null : month.subtract({ months: 1 }).toString();
  const nextMonth = current.until(month, { largestUnit: "months" }).months >= 12 ? null : month.add({ months: 1 }).toString();
  const profilePath = getPathname({ locale, href: { pathname: "/artists/[slug]", params: { slug } } });
  const streaming = new Set(["spotify", "apple_music", "youtube", "soundcloud"]);
  const music = artist.links.filter(link =>
    streaming.has(link.kind) || (link.kind === "other" && /^https?:\/\/(?:www\.)?mixcloud\.com\//i.test(link.url)),
  );
  const social = artist.links.filter(link => !music.includes(link));
  const artistName = artist.displayName;
  type ProfilePreview = typeof artist.preview;
  function platforms(items: typeof social, label: string, preview?: ProfilePreview) {
    if (!items.length && !preview) return null;
    return (
      <ul className="artist-platforms" aria-label={label}>
        {preview && (
          <li className="artist-demo">
            <PreviewPlayer preview={preview} artistName={artistName} variant="profile" />
          </li>
        )}
        {items.map(link => {
          let name = link.kind === "other" ? link.label : links(link.kind);
          if (!name) {
            if (!URL.canParse(link.url)) return null;
            name = new URL(link.url).hostname.replace(/^www\./, "");
          }
          return (
            <li key={link.id}>
              <a href={link.url} target="_blank" rel="noopener noreferrer" aria-label={name} title={name}>
                <SocialIcon kind={link.kind} className="size-6 shrink-0" />
                <span>{name}</span>
              </a>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <div className="artist-tools">
        <Link className="mr-auto inline-flex min-h-11 items-center gap-1.5 text-muted hover:text-ink" href="/artists">
          <span aria-hidden="true">←</span> {t("title")}
        </Link>
        <ShortlistButton slug={artist.slug} displayName={artist.displayName} variant="pill" />
        <ShareControl
          title={share("titleArtist", { name: artist.displayName })}
          shareText={share("artistText", { name: artist.displayName })}
          url={profilePath}
        />
      </div>

      <header className="artist-profile">
        <Gallery items={artist.gallery} name={artist.displayName}>
          <ArtistAvatar
            photoId={artist.photoId}
            alt={artist.altText}
            displayName={artist.displayName}
            size={224}
            sizes="(max-width: 639px) 76px, (max-width: 1023px) 192px, 224px"
            eager
            className="size-full rounded-2xl object-cover object-[50%_20%]"
            monogramClassName="cover-art size-full rounded-2xl"
          />
        </Gallery>
        <div className="min-w-0 self-center">
          <h1 className="text-2xl font-bold leading-[1.02] tracking-[-0.04em] break-words sm:text-4xl lg:text-5xl">
            {artist.displayName}<span className="text-accent">.</span>
          </h1>
          <p className="mt-1 text-[13px] text-muted sm:mt-2 sm:text-base">
            {[artist.artistType && types(artist.artistType), artist.baseCity].filter(Boolean).join(" · ")}
          </p>
          {artist.genres.length > 0 && (
            <p className="artist-genres">
              <span className="sr-only">{links("genres")} </span>
              {artist.genres.map(genre => genre.label).join(", ")}
            </p>
          )}
        </div>
        {artist.tagline && <p className="artist-tagline">{artist.tagline}</p>}
        {(artist.preview || artist.links.length > 0) && (
          <div className="artist-connections">
            <div className="platform-groups">
              {platforms(music, t("listenOn"), artist.preview)}
              {platforms(social, t("followOn"))}
            </div>
          </div>
        )}
      </header>

      <div id="availability" className="mt-4 border-t border-rule pt-4 sm:mt-7 sm:pt-7">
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
      {artist.bio && (
        <section className="mt-6 max-w-2xl border-t border-rule pt-5 sm:mt-8 sm:pt-6">
          <p className="text-sm leading-relaxed text-pretty text-muted sm:text-base">{artist.bio}</p>
        </section>
      )}
    </>
  );
}
