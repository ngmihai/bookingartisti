import { ArtistCard } from "@/components/artist-card";
import { ArtistAsk } from "@/components/artist-ask";
import { askEnabled } from "@/server/ask/provider";
import { ArtistSearch } from "@/components/artist-search";
import { ArtistAvatar } from "@/components/artist-photo";
import { listFeaturedArtists, listGenresAndEventTypes } from "@/server/artist-search";
import { longestInquiryHours } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { dateLimits } from "@/search-schema";
import { Link } from "@/i18n/navigation";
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
  return {
    title: t("metadataTitle"),
    description: t("description"),
    alternates: {
      canonical: url(locale),
      languages: { ro: url("ro"), en: url("en"), "x-default": url("ro") },
    },
  };
}

export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("Home");
  const [actor, format, { items }, { genres }, hours] = await Promise.all([
    getActor(),
    getFormatter(),
    listFeaturedArtists(getDb(), locale),
    listGenresAndEventTypes(getDb(), locale),
    longestInquiryHours(getDb()),
  ]);
  const limits = dateLimits();
  const lead = items.find((a) => a.photoId);
  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={Boolean(actor)} />
      <main className="pb-20">
        <section className="storefront">
          <div>
            <p className="flex items-center gap-3 text-xs font-bold tracking-[.15em] uppercase">
              <span className="status-dot ml-1 size-2 rounded-full bg-accent" />
              {t("status")}
            </p>
            <h1 className="mt-6 font-bold">
              {t.rich("heading", {
                line: (chunks) => <span className="block">{chunks}</span>,
                accent: (chunks) => <span className="text-accent">{chunks}</span>,
              })}
            </h1>
            <p className="description mt-5 max-w-[28em] text-pretty text-muted">{t("description")}</p>
          </div>
          {lead ? (
            <Link
              className="relative hidden lg:block"
              href={{ pathname: "/artists/[slug]", params: { slug: lead.slug } }}
            >
              <ArtistAvatar
                size={960}
                photoId={lead.photoId}
                alt={lead.altText}
                displayName={lead.displayName}
                className="aspect-[4/3] w-full rounded-xl object-cover"
                monogramClassName="cover-art"
              />
              <span className="absolute bottom-5 left-5 rounded-full bg-paper px-4 py-2 font-bold">
                {lead.displayName} →
              </span>
            </Link>
          ) : (
            <Record brand={t("brand")} />
          )}
        </section>
        <ArtistSearch home genres={genres} limits={limits} />
        {askEnabled() && <ArtistAsk limits={limits} />}
        {items.length > 0 && (
          <section className="mt-14 sm:mt-20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="store-title">{t("featured")}</h2>
              <Link className="text-link inline-flex min-h-11 items-center" href="/artists">
                {t("all")} →
              </Link>
            </div>
            <div className="roster mt-7">
              {items.map((a) => (
                <ArtistCard key={a.slug} artist={a} />
              ))}
            </div>
          </section>
        )}
        <section className="mt-16 border-t border-rule pt-10">
          <h2 className="store-title">{t("how")}</h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-3">
            {(["one", "two", "three"] as const).map((step, i) => (
              <li className="flex items-start gap-4 text-lg font-medium" key={step}>
                <span
                  aria-hidden
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-accent font-bold text-[#161615]"
                >
                  {i + 1}
                </span>
                {step === "two" && hours ? t("timed", { hours }) : t(step)}
              </li>
            ))}
          </ol>
        </section>
      </main>
      <footer className="flex items-center justify-center border-t border-rule py-6 text-center text-sm font-medium text-muted sm:py-8">
        <span>{t("copyright", { year: format.dateTime(new Date(), { year: "numeric" }) })}</span>
      </footer>
    </div>
  );
}
