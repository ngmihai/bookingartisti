import { ArtistAsk } from "@/components/artist-ask";
import { ArtistCard } from "@/components/artist-card";
import { ArtistSearch } from "@/components/artist-search";
import { FeaturedCarousel } from "@/components/featured-carousel";
import { ShortlistBar } from "@/components/shortlist-bar";
import { askEnabled } from "@/server/ask/provider";
import { listFeaturedArtists, listGenresAndEventTypes } from "@/server/artist-search";
import { getDb } from "@/server/db";
import { dateLimits } from "@/search-schema";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Record } from "@/components/record";
import { SiteHeader } from "@/components/site-header";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getActor } from "@/server/auth";
import { publicOrigin } from "@/server/config";

export async function generateMetadata({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: "Home" });
  const origin = publicOrigin();
  const url = (value: "ro" | "en") => new URL(getPathname({ locale: value, href: "/" }), origin).href;
  const ogImage = new URL(`/api/v1/og?locale=${locale}`, origin).href;
  return {
    title: t("metadataTitle"),
    description: t("description"),
    alternates: {
      canonical: url(locale),
      languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") },
    },
    openGraph: {
      title: t("metadataTitle"),
      description: t("description"),
      images: [{ url: ogImage, width: 1200, height: 630, alt: t("brand") }],
    },
    twitter: { card: "summary_large_image", title: t("metadataTitle"), description: t("description"), images: [ogImage] },
  };
}

export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("Home");
  const [actor, format, { items }, { genres }] = await Promise.all([
    getActor(),
    getFormatter(),
    listFeaturedArtists(getDb(), locale),
    listGenresAndEventTypes(getDb(), locale),
  ]);
  const limits = dateLimits();
  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={Boolean(actor)} />
      <main className="pb-12">
        <section className="storefront">
          <div>
            <h1 className="font-bold">
              {t.rich("heading", {
                line: (chunks) => <span className="block">{chunks}</span>,
                accent: (chunks) => <span className="text-accent">{chunks}</span>,
              })}
            </h1>
            <p className="description mt-4 max-w-[28em] text-pretty text-muted sm:mt-5">{t("description")}</p>
          </div>
          <Record brand={t("brand")} />
        </section>
        <ArtistSearch home genres={genres} limits={limits} />
        {askEnabled() && <ArtistAsk limits={limits} />}
        {items.length > 0 && (
          <FeaturedCarousel title={t("featured")} allLabel={t("all")}>
            {items.map((a, index) => (
              <ArtistCard key={a.slug} artist={a} eager={index === 0} />
            ))}
          </FeaturedCarousel>
        )}
        <section aria-labelledby="how-to-book" className="mt-10 border-t border-rule pt-7 sm:mt-12 sm:pt-8">
          <h2 id="how-to-book" className="store-title">{t("how")}</h2>
          <ol className="booking-steps mt-6 grid gap-6 md:mt-8 md:grid-cols-3 md:gap-8">
            {(["request", "reply", "confirm"] as const).map((step, index) => (
              <li key={step} className="grid grid-cols-[1.625rem_1fr] items-start gap-x-4 md:block">
                <span aria-hidden="true" className="step-number text-xl font-bold tabular-nums tracking-tight text-accent">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="text-xl font-bold tracking-tight">{t(`steps.${step}.title`)}</h3>
                  <p className="mt-1 text-[15px] leading-relaxed text-pretty text-muted md:mt-2 lg:text-base">
                    {t(`steps.${step}.description`)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <ShortlistBar />
      <footer className="flex items-center justify-center border-t border-rule py-6 text-center text-sm font-medium text-muted sm:py-8">
        <span>{t("copyright", { year: format.dateTime(new Date(), { year: "numeric" }) })}</span>
      </footer>
    </div>
  );
}
