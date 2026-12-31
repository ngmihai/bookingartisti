"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { galleryChangeSchema, maxGalleryPhotos, maxGalleryVideos } from "@/gallery-schema";
import { photoTypes } from "@/artist-schema";
import type { ArtistProfile } from "@/server/profiles";
import { photoLoader } from "./artist-photo";
import { SocialIcon } from "./social-icons";

export function GalleryEditor({
  items,
  dirty,
  pending,
  onChange,
}: {
  items: ArtistProfile["gallery"];
  dirty: boolean;
  pending: boolean;
  onChange: (data: FormData, done: (saved: boolean) => void) => void;
}) {
  const t = useTranslations("Portal");
  const [notice, setNotice] = useState<
    "gallerySaved" | "galleryFailed" | "invalidVideo" | "invalidPhoto" | "videoDuplicate"
  >();
  const [removing, setRemoving] = useState<string>();
  const videos = items.filter((item) => item.kind === "video_link");
  const photos = items.length - videos.length;

  function submit(data: FormData, form?: HTMLFormElement) {
    const input = galleryChangeSchema.safeParse({ ...Object.fromEntries(data), file: data.get("photo") });
    if (!input.success) {
      setNotice(data.get("action") === "video" ? "invalidVideo" : "invalidPhoto");
      return;
    }
    const change = input.data;
    if (change.action === "video" && videos.some((item) => item.url === change.url)) {
      setNotice("videoDuplicate");
      return;
    }
    setNotice(undefined);
    setRemoving(undefined);
    onChange(data, (saved) => {
      if (saved) form?.reset();
      setNotice(saved ? "gallerySaved" : "galleryFailed");
    });
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit(new FormData(event.currentTarget), event.currentTarget);
  }

  function edit(mediaId: string, action: "up" | "down" | "remove") {
    const data = new FormData();
    data.set("mediaId", mediaId);
    data.set("action", action);
    submit(data);
  }

  return (
    <details className="panel mt-6 min-w-0">
      <summary className="cursor-pointer font-bold">{t("gallery")}</summary>
      <p className="mt-2 text-sm text-muted">
        {t("galleryHint", { photos: maxGalleryPhotos, videos: maxGalleryVideos })}
      </p>
      {dirty && <p className="mt-3 text-sm">{t("gallerySaveFirst")}</p>}
      <fieldset disabled={dirty || pending} className="mt-4 grid min-w-0 gap-4">
        {items.length > 0 && (
          <ol className="divide-y divide-rule" aria-label={t("galleryOrder")}>
            {items.map((item, index) => {
              const video = item.kind === "video_link";
              const name = item.alt || t("videoLabel", { number: index + 1 });
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
                  <div className="flex min-w-0 flex-1 basis-44 items-center gap-2">
                    <span className="text-sm text-muted tabular-nums">{index + 1}.</span>
                    {video ? (
                      <SocialIcon kind="youtube" className="size-10 shrink-0 text-red-500" />
                    ) : (
                      <Image
                        loader={photoLoader}
                        src={`/api/v1/photos/${item.id}`}
                        alt=""
                        width={56}
                        height={44}
                        className="h-11 w-14 rounded-lg object-cover"
                      />
                    )}
                    <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      {name}
                      {video && <span className="block text-xs text-muted">{item.url}</span>}
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    {removing === item.id ? (
                      <>
                        <button
                          type="button"
                          className="min-h-11 cursor-pointer px-2 text-sm"
                          onClick={() => setRemoving(undefined)}
                        >
                          {t("galleryCancel")}
                        </button>
                        <button
                          type="button"
                          className="min-h-11 cursor-pointer px-2 text-sm font-bold text-alert"
                          onClick={() => edit(item.id, "remove")}
                        >
                          {t("galleryConfirm")}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="icon-button disabled:opacity-30"
                          disabled={index === 0}
                          title={t("moveUp", { name })}
                          aria-label={t("moveUp", { name })}
                          onClick={() => edit(item.id, "up")}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="icon-button disabled:opacity-30"
                          disabled={index === items.length - 1}
                          title={t("moveDown", { name })}
                          aria-label={t("moveDown", { name })}
                          onClick={() => edit(item.id, "down")}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="min-h-11 cursor-pointer px-2 text-sm font-medium hover:underline"
                          onClick={() => setRemoving(item.id)}
                        >
                          {t(video ? "removeVideo" : "removePhoto")}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div className="grid items-start gap-5 md:grid-cols-2">
          {photos < maxGalleryPhotos && (
            <form onSubmit={add} className="grid min-w-0 gap-3">
              <input type="hidden" name="action" value="add" />
              <label className="field">
                {t("choosePhoto")}
                <input type="file" name="photo" required accept={photoTypes.join(",")} />
              </label>
              <label className="field">
                {t("galleryAlt")}
                <input name="alt" required maxLength={250} />
              </label>
              <button className="secondary">{t("addPhoto")}</button>
            </form>
          )}
          {videos.length < maxGalleryVideos && (
            <form onSubmit={add} className="grid min-w-0 gap-3">
              <input type="hidden" name="action" value="video" />
              <label className="field">
                {t("videoUrl")}
                <input name="url" type="url" required maxLength={2048} placeholder={t("videoExample")} />
              </label>
              <label className="field">
                {t("videoTitle")}
                <input name="alt" maxLength={120} />
              </label>
              <button className="secondary">{t("addVideo")}</button>
            </form>
          )}
        </div>
        {notice && (
          <p role="status" className="text-sm font-medium">
            {t(notice)}
          </p>
        )}
      </fieldset>
    </details>
  );
}
