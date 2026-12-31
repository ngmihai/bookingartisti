"use client";

import { useLocale, useTranslations } from "next-intl";
import { getPathname, Link } from "@/i18n/navigation";
import { encodeShortlist } from "@/shortlist-url";
import { ShareControl } from "./share-control";
import { clearShortlist, toggleShortlist, useShortlist } from "./shortlist";

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20.5s-7-4.4-9.2-8.6C1.1 8.5 3.2 4.5 7 4.5c2.1 0 3.7 1.1 5 2.7 1.3-1.6 2.9-2.7 5-2.7 3.8 0 5.9 4 4.2 7.4C19 16.1 12 20.5 12 20.5Z" />
    </svg>
  );
}

export function ShortlistButton({
  slug,
  displayName,
  variant = "card",
}: {
  slug: string;
  displayName: string;
  variant?: "card" | "pill";
}) {
  const t = useTranslations("Shortlist");
  const items = useShortlist();
  const saved = items.some((entry) => entry.slug === slug);

  if (variant === "pill") {
    return (
      <button
        type="button"
        aria-pressed={saved}
        aria-label={t(saved ? "removeFor" : "saveFor", { name: displayName })}
        onClick={() => toggleShortlist({ slug, displayName })}
        className="artist-save inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-2 text-sm font-bold transition-colors hover:bg-control"
      >
        <span className={saved ? "text-accent" : "text-muted"}>
          <HeartIcon filled={saved} />
        </span>
        <span>{t(saved ? "saved" : "save")}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={t(saved ? "removeFor" : "saveFor", { name: displayName })}
      onClick={() => toggleShortlist({ slug, displayName })}
      className={`absolute top-3 left-3 z-10 grid size-11 cursor-pointer place-items-center rounded-full border shadow-md backdrop-blur-sm transition-colors ${
        saved
          ? "border-accent bg-accent text-[#161615]"
          : "border-white/25 bg-[#161615]/75 text-[#faf9f3] hover:bg-[#161615]"
      }`}
    >
      <HeartIcon filled={saved} />
    </button>
  );
}

export function ShortlistBar({
  preserveQuery = {},
}: {
  preserveQuery?: { date?: string; country?: string; county?: string; city?: string };
}) {
  const t = useTranslations("Shortlist");
  const s = useTranslations("Share");
  const locale = useLocale();
  const items = useShortlist();

  if (items.length === 0) return null;

  const slugs = items.map((entry) => entry.slug).join(",");
  const query: Record<string, string> = { shortlist: slugs };
  if (preserveQuery.date) query.date = preserveQuery.date;
  if (preserveQuery.country) query.country = preserveQuery.country;
  if (preserveQuery.county) query.county = preserveQuery.county;
  if (preserveQuery.city) query.city = preserveQuery.city;

  const basePath = getPathname({ locale, href: "/artists" });
  const params = new URLSearchParams({ ...query, shortlist: encodeShortlist(slugs) });
  const path = `${basePath}?${params}`;

  const shareText = t("whatsappIntro");

  return (
    <aside
      aria-label={t("count", { count: items.length })}
      className="shortlist-bar fixed inset-x-3 z-40 mx-auto max-w-2xl rounded-2xl border border-rule bg-surface/95 px-2 py-1.5 shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between gap-2">
        <Link
          href={{ pathname: "/artists", query }}
          className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-full px-1.5 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-ink hover:text-paper sm:text-sm"
        >
          <span className="text-accent">
            <HeartIcon filled />
          </span>
          <span className="truncate">{t("count", { count: items.length })}</span>
          <span aria-hidden="true" className="shrink-0">→</span>
        </Link>

        <div className="flex shrink-0 items-center gap-1.5">
          <ShareControl
            title={s("titleShortlist", { count: items.length })}
            shareText={shareText}
            url={path}
          />
          <button
            type="button"
            aria-label={t("clear")}
            title={t("clear")}
            onClick={clearShortlist}
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border border-rule text-base leading-none text-muted hover:border-ink hover:bg-control hover:text-ink"
          >
            ×
          </button>
        </div>
      </div>
    </aside>
  );
}
