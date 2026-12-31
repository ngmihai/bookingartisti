"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

function ArrowLeft() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function ArrowRight() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export function FeaturedCarousel({
  title,
  allLabel,
  children,
}: {
  title: string;
  allLabel: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("Home");
  const trackRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(true);

  function syncEdges() {
    const el = trackRef.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft < el.scrollWidth - el.clientWidth - 4);
  }

  function slide(direction: -1 | 1) {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(260, el.clientWidth * 0.85);
    el.scrollBy({ left: direction * distance, behavior: "smooth" });
  }

  return (
    <section className="mt-8 sm:mt-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="store-title">{title}</h2>
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-1.5 sm:flex">
            <button
              type="button"
              aria-label={t("prevSlide")}
              disabled={!canPrev}
              onClick={() => slide(-1)}
              className="grid size-9 cursor-pointer place-items-center rounded-full border border-rule bg-surface text-ink transition-colors hover:border-ink hover:bg-control disabled:cursor-default disabled:opacity-35"
            >
              <ArrowLeft />
            </button>
            <button
              type="button"
              aria-label={t("nextSlide")}
              disabled={!canNext}
              onClick={() => slide(1)}
              className="grid size-9 cursor-pointer place-items-center rounded-full border border-rule bg-surface text-ink transition-colors hover:border-ink hover:bg-control disabled:cursor-default disabled:opacity-35"
            >
              <ArrowRight />
            </button>
          </div>
          <Link className="text-link inline-flex min-h-10 items-center sm:ml-2" href="/artists">
            {allLabel} →
          </Link>
        </div>
      </div>
      <div
        ref={trackRef}
        onScroll={syncEdges}
        className="featured-track mt-4 sm:mt-5"
      >
        {children}
      </div>
    </section>
  );
}
