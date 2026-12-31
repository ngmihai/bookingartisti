"use client";

import { OverlayClose } from "@/components/ui/overlay-close";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import type { GalleryItem } from "@/gallery-schema";
import { photoLoader } from "./artist-photo";
import { SocialIcon } from "./social-icons";

export function Gallery({
  items,
  name,
  children,
}: {
  items: GalleryItem[];
  name: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const t = useTranslations("Catalogue");
  if (!items.length) return <div className="artist-portrait">{children}</div>;

  const videoFirst = Boolean(items[0].url);
  const selected = index === null ? null : items[index];
  function step(delta: number) {
    setIndex((current) => ((current ?? 0) + delta + items.length) % items.length);
  }

  return (
    <>
      <button
        type="button"
        className="artist-portrait gallery-trigger"
        aria-haspopup="dialog"
        aria-label={t(videoFirst ? "openVideoGallery" : "openGallery", { name, count: items.length })}
        onClick={() => {
          setIndex(0);
          ref.current?.showModal();
        }}
      >
        {children}
        <span aria-hidden="true">
          {videoFirst ? (
            <SocialIcon kind="youtube" className="size-4" />
          ) : (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <circle cx="8" cy="9" r="1" />
              <path d="m3 17 5-4 4 3 4-6 5 7" />
            </svg>
          )}
          {t(videoFirst ? "video" : "gallery")}
        </span>
      </button>
      <dialog
        ref={ref}
        aria-label={t("gallery")}
        className="artist-gallery"
        onClose={() => setIndex(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) ref.current?.close();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            step(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
      >
        <div className="grid gap-3 p-3 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-bold">{name}</span>
            <OverlayClose onClose={() => ref.current?.close()} />
          </div>
          {selected && index !== null && (
            <>
              <div className="gallery-stage">
                {selected.url ? (
                  <a
                    className="flex max-w-full flex-col items-center gap-4 rounded-xl p-5 text-center [overflow-wrap:anywhere]"
                    href={selected.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <SocialIcon kind="youtube" className="size-14 text-red-500" />
                    {selected.alt && <strong className="text-xl">{selected.alt}</strong>}
                    <span className="font-bold underline underline-offset-4">{t("watchYoutube")} ↗</span>
                  </a>
                ) : (
                  <Image
                    key={selected.id}
                    loader={photoLoader}
                    src={`/api/v1/photos/${selected.id}`}
                    alt={selected.alt || name}
                    width={1600}
                    height={1200}
                    sizes="(max-width: 860px) 94vw, 820px"
                    loading="eager"
                    className="size-full object-contain"
                  />
                )}
              </div>
              {items.length > 1 && (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label={t("prevMedia")}
                    onClick={() => step(-1)}
                    className="icon-button"
                  >
                    ←
                  </button>
                  <span aria-live="polite" className="text-sm font-bold tabular-nums">
                    {index + 1} / {items.length}
                  </span>
                  <button
                    type="button"
                    aria-label={t("nextMedia")}
                    onClick={() => step(1)}
                    className="icon-button"
                  >
                    →
                  </button>
                </div>
              )}
              {items.length > 1 && (
                <div className="flex flex-wrap justify-center gap-1">
                  {items.map((item, i) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={i === index}
                      aria-label={t(item.url ? "selectVideo" : "selectPhoto", { number: i + 1 })}
                      onClick={() => setIndex(i)}
                      className="grid size-11 cursor-pointer place-items-center overflow-hidden rounded-lg border-2 border-transparent aria-pressed:border-accent"
                    >
                      {item.url ? (
                        <SocialIcon kind="youtube" className="size-7 text-red-500" />
                      ) : (
                        <Image
                          loader={photoLoader}
                          src={`/api/v1/photos/${item.id}`}
                          alt=""
                          width={64}
                          height={64}
                          className="size-full object-cover"
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
