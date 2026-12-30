import { areaName, type Area } from "@/regions";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { ArtistCardData } from "@/server/artist-search";
import { ArtistAvatar } from "./artist-photo";

export function ArtistCard({
  artist: a,
  city,
  area,
  eventType,
}: {
  artist: ArtistCardData;
  city?: string;
  area?: Area;
  eventType?: string;
}) {
  const t = useTranslations("Search"),
    c = useTranslations("Catalogue"),
    types = useTranslations("Types");
  const locale = useLocale();
  const day = a.availability;
  return (
    <Link
      className="performer group"
      data-palette={a.displayName.charCodeAt(0) % 3}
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
      <div className="relative overflow-hidden rounded-xl">
        <ArtistAvatar
          displayName={a.displayName}
          photoId={a.photoId}
          alt={a.altText}
          size={720}
          className="aspect-[5/4] w-full object-cover motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105"
          monogramClassName="cover-art aspect-[5/4]"
        />
        {day && (
          <strong className="absolute bottom-4 left-4 rounded-full bg-paper px-4 py-2 text-sm text-ink">
            <span className="day-key" data-state={day.status} />
            {c(day.status)}
            {day.waitlistEligible && <> · {t("waiting")}</>}
          </strong>
        )}
      </div>
      <h3 className="mt-4 text-3xl font-bold tracking-[-.05em]">{a.displayName}</h3>
      <p className="mt-1 text-muted">
        {[a.artistType && types(a.artistType), a.baseCity, ...a.genres.slice(0, 2).map((g) => g.label)]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {a.tagline && <p className="mt-2 line-clamp-2">{a.tagline}</p>}
      {a.eventMatch && <p className="mt-2 font-medium">{t("eventMatch")}</p>}
      {a.travel && (
        <p className="mt-2 font-medium">{t(a.travel, { city: city ?? areaName(area ?? {}, locale) })}</p>
      )}
      {!!day?.cities.length && <p>{t("gig", { city: day.cities.join(", ") })}</p>}
      <span className="mt-3 inline-flex min-h-11 items-center gap-2 font-bold group-hover:underline">
        {t("open")}{" "}
        <span aria-hidden className="text-accent">
          →
        </span>
      </span>
    </Link>
  );
}
