"use client";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { photoLoader } from "./artist-photo";
type Photo = { id: string; alt: string | null };
export function Gallery({ photos, name }: { photos: Photo[]; name: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(photos[0]);
  const t = useTranslations("Catalogue");
  if (!photos.length) return null;
  return (
    <section aria-label={t("gallery")} className="mt-6 flex gap-3 overflow-x-auto py-2">
      {photos.map((p, i) => (
        <button
          type="button"
          className="shrink-0 cursor-zoom-in"
          key={p.id}
          onClick={() => {
            select(p);
            ref.current?.showModal();
          }}
        >
          <Image
            loader={photoLoader}
            src={`/api/v1/photos/${p.id}`}
            alt={p.alt || `${name} · ${i + 1}`}
            width={280}
            height={200}
            className="h-28 w-40 rounded-lg object-cover"
          />
        </button>
      ))}
      <dialog
        ref={ref}
        aria-label={t("gallery")}
        className="m-auto max-h-[92svh] rounded-xl bg-paper p-3 text-ink backdrop:bg-black/80"
      >
        <button className="secondary mb-2" onClick={() => ref.current?.close()}>
          {t("close")} ×
        </button>
        <Image
          loader={photoLoader}
          src={`/api/v1/photos/${selected.id}`}
          alt={selected.alt || name}
          width={1600}
          height={1200}
          className="max-h-[72svh] w-auto object-contain"
        />
      </dialog>
    </section>
  );
}
