"use client";

import Image, { type ImageLoaderProps } from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { updateProfile } from "@/app/account-actions";
import { linkKinds, maxPhotoBytes, photoTypes, profileSchema } from "@/artist-schema";
import type { ArtistProfile } from "@/server/profiles";

// The authenticated image handler must receive the browser's cookies.
function photoLoader({ src, width }: ImageLoaderProps) {
  return `${src}?w=${width <= 128 ? 128 : width <= 256 ? 256 : 512}`;
}

export function ProfileForm({ profile }: { profile: ArtistProfile }) {
  const t = useTranslations("Portal");
  const [result, setResult] = useState<Awaited<ReturnType<typeof updateProfile>>>();
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<string>();
  const [dirty, setDirty] = useState(false);
  // Keep the revision paired with the editable fields, even on a server refresh.
  const revision = useRef(profile.revision);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const photoUrl = preview ?? (profile.photoId ? `/api/v1/photos/${profile.photoId}` : null);

  return (
    <form method="post" encType="multipart/form-data" onChange={() => {
      setDirty(true);
      setResult((status) => status === "saved" ? undefined : status);
    }} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      // Do not serialize the browser's empty file placeholder as an upload.
      if (!fileInput.current?.files?.length) data.delete("photo");
      const input = profileSchema.safeParse({ ...Object.fromEntries(data), genres: data.getAll("genres") });
      if (!input.success) return setResult("invalid");
      if (photoUrl && !input.data.altText) return setResult("missingAlt");
      setResult(undefined);
      start(async () => {
        const status = await updateProfile(profile.id, revision.current, data).catch(() => "failed" as const);
        if (status === "saved") {
          revision.current += 1;
          setDirty(false);
          if (fileInput.current) fileInput.current.value = "";
          setPreview(undefined);
        }
        setResult(status);
      });
    }}>
      <h1 className="break-words">{profile.displayName}<span className="text-accent">.</span></h1>
      <fieldset disabled={pending} className="workspace mt-10">
        <div className="panel grid min-w-0 gap-5">
          <h2>{t("photo")}</h2>
          {photoUrl ? (
            <Image src={photoUrl} loader={photoLoader} unoptimized={Boolean(preview)}
              alt={preview ? t("preview") : profile.altText ?? ""} width={128} height={128}
              className="size-32 rounded-xl object-cover" />
          ) : (
            <span aria-hidden="true" className="grid size-32 place-items-center rounded-xl bg-control text-5xl font-bold">
              {profile.displayName.slice(0, 1)}
            </span>
          )}
          <label className="field">{t("choosePhoto")}
            <input type="file" name="photo" ref={fileInput} accept={photoTypes.join(",")}
              aria-describedby="photo-hint" onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                setPreview(undefined);
                setResult(undefined);
                if (!file) return;
                if (!file.size || file.size > maxPhotoBytes || !photoTypes.includes(file.type)) {
                  event.currentTarget.value = "";
                  return setResult("invalidPhoto");
                }
                setPreview(URL.createObjectURL(file));
              }} />
          </label>
          <p id="photo-hint" className="-mt-3 text-sm text-muted">{t("photoHint")}</p>
          <label className="field">{t("altText")}
            <input name="altText" required={Boolean(photoUrl)} maxLength={250} defaultValue={profile.altText ?? ""} />
          </label>
          <div className="grid gap-2 border-t border-rule pt-5">
            <h3 className="font-bold">{t("draft")}</h3>
            <ul className="list-inside list-disc text-sm text-muted marker:text-accent">
              {!profile.photoId && <li>{t("missingPhoto")}</li>}
              {!profile.bioRo && <li>{t("missingRo")}</li>}
              {!profile.bioEn && <li>{t("missingEn")}</li>}
            </ul>
          </div>
        </div>
        <div className="grid min-w-0 gap-7">
          <section className="grid gap-5">
            <h2>{t("details")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">{t("name")}
                <input name="displayName" defaultValue={profile.displayName} maxLength={100} required />
              </label>
              <label className="field">{t("city")}
                <input name="baseCity" defaultValue={profile.baseCity ?? ""} maxLength={120} />
              </label>
            </div>
            <label className="field">{t("bioRo")}
              <textarea lang="ro" name="bioRo" rows={4} defaultValue={profile.bioRo} maxLength={5000} />
            </label>
            <label className="field">{t("bioEn")}
              <textarea lang="en" name="bioEn" rows={4} defaultValue={profile.bioEn} maxLength={5000} />
            </label>
          </section>
          <fieldset>
            <legend className="mb-4 font-bold">{t("genres")}</legend>
            <div className="flex flex-wrap gap-2">
              {profile.genres.map((genre) => (
                <label key={genre.id} className="genre">
                  <input type="checkbox" name="genres" value={genre.id} defaultChecked={genre.selected} />
                  {genre.label}
                </label>
              ))}
            </div>
          </fieldset>
          <section>
            <h2>{t("links")}</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {linkKinds.map((kind) => (
                <label key={kind} className="field">{t(kind)}
                  <input type="url" name={kind} maxLength={2048}
                    defaultValue={profile.links.find((link) => link.kind === kind)?.url ?? ""} />
                </label>
              ))}
            </div>
          </section>
        </div>
      </fieldset>
      <div className="sticky bottom-0 mt-9 flex items-center justify-end gap-5 border-t border-rule bg-paper py-4">
        {result && <p role="status" className="notice">{t(result)}</p>}
        <button className="primary shrink-0" disabled={pending}>{t(pending ? "working" : "save")}</button>
      </div>
    </form>
  );
}
