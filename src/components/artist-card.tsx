import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { areaName, type Area } from "@/regions";
import type { ArtistCardData } from "@/server/artist-search";
import { ArtistAvatar } from "./artist-photo";
import { PreviewPlayer } from "./preview-player";
import { ShortlistButton } from "./shortlist-bar";

export function ArtistCard({
  artist: a,
  city,
  area,
  eventType,
  eager = false,
}: {
  artist: ArtistCardData;
  city?: string;
  area?: Area;
  eventType?: string;
  eager?: boolean;
}) {
  const t = useTranslations("Search");
  const c = useTranslations("Catalogue");
  const types = useTranslations("Types");
  const locale = useLocale();
  const day = a.availability;

  return (
    <div className="performer relative" data-palette={a.displayName.charCodeAt(0) % 3}>
      <ShortlistButton slug={a.slug} displayName={a.displayName} variant="card" />
      {a.preview && (
        <PreviewPlayer preview={a.preview} artistName={a.displayName} variant="card" />
      )}
      <Link
        className="group block"
        href={{
          pathname: "/artists/[slug]",
          params: { slug: a.slug },
          query: {
            ...(day ? { date: day.date } : {}),
            ...(city ? { city } : {}),
            ...area,
            ...(eventType ? { eventType } : {}),
          },
        }}
      >
        <div className="artist-art relative">
          <div className="overflow-hidden rounded-xl">
            <ArtistAvatar
              displayName={a.displayName}
              photoId={a.photoId}
              alt={a.altText}
              size={720}
              sizes="(max-width: 760px) 92vw, (max-width: 1160px) 44vw, 400px"
              eager={eager}
              className="aspect-[5/4] w-full object-cover object-[50%_20%] motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105"
              monogramClassName="cover-art aspect-[5/4]"
            />
          </div>
          {day && (
            <strong className="absolute bottom-4 left-4 rounded-full bg-paper px-4 py-2 text-sm text-ink">
              <span className="day-key" data-state={day.status} />
              {c(day.status)}
              {day.waitlistEligible && <> · {t("waiting")}</>}
            </strong>
          )}
        </div>
        <h3 className="mt-3 text-2xl font-bold tracking-[-.045em]">{a.displayName}</h3>
        <p className="mt-0.5 text-sm text-muted">
          {[a.artistType && types(a.artistType), a.baseCity, ...a.genres.slice(0, 2).map((g) => g.label)]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {a.tagline && <p className="card-tagline mt-1.5 line-clamp-2 text-sm">{a.tagline}</p>}
        {a.eventMatch && <p className="mt-1.5 text-sm font-medium">{t("eventMatch")}</p>}
        {a.travel && (
          <p className="mt-1.5 text-sm font-medium">{t(a.travel, { city: city ?? areaName(area ?? {}, locale) })}</p>
        )}
        {!!day?.cities.length && <p className="text-sm">{t("gig", { city: day.cities.join(", ") })}</p>}
        <span className="mt-2 inline-flex min-h-9 items-center gap-1.5 text-sm font-bold group-hover:underline">
          <span className="card-open">{t("open")}</span>
          <span className="card-compact-open">{t("compactOpen")}</span>
          <span aria-hidden="true" className="text-accent">
            →
          </span>
        </span>
      </Link>
    </div>
  );
}
