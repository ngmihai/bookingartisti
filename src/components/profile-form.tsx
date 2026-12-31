"use client";

import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { galleryAction, previewAction, toggleArtistVisibility, updateProfile } from "@/app/account-actions";
import {
  artistTypes,
  extractCustomLinks,
  inquiryHourOptions,
  linkKinds,
  maxCustomLinks,
  maxPhotoBytes,
  maxPreviewBytes,
  minGigMinuteOptions,
  photoTypes,
  previewAccept,
  profileSchema,
} from "@/artist-schema";
import { artistInitials } from "@/artist-initials";
import { photoLoader } from "@/components/artist-photo";
import { SocialIcon } from "./social-icons";
import { GalleryEditor } from "./gallery-editor";
import { PhoneInput } from "@/components/phone-input";
import { noPasswordManager } from "@/form-attrs";
import { Link } from "@/i18n/navigation";
import type { ArtistProfile } from "@/server/profiles";

export function ProfileForm({ profile, eventTypes, canPublish = false }: { eventTypes:{id:string;label:string}[];profile: ArtistProfile; canPublish?: boolean }) {
  const t = useTranslations("Portal");
  const types = useTranslations("Types");
  const tb = useTranslations("Booking");
  const tc = useTranslations("Catalogue");
  const locale = useLocale() as "ro" | "en";
  const [result, setResult] = useState<Awaited<ReturnType<typeof updateProfile>>>();
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [isPublic, setIsPublic] = useState(profile.isPublic);
  const [customRows, setCustomRows] = useState(() =>
    profile.links
      .filter((link) => link.kind === "other")
      .map((link, index) => ({ key: `init-${index}`, label: link.label ?? "", url: link.url })),
  );
  const [activePreview, setActivePreview] = useState(profile.preview);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const nextCustomKey = useRef(customRows.length);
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
  const requestWindows = profile.inquiryHours != null && !inquiryHourOptions.includes(profile.inquiryHours)
    ? [...inquiryHourOptions, profile.inquiryHours].sort((a, b) => a - b)
    : inquiryHourOptions;
  const photoUrl = preview ?? (profile.photoId ? `/api/v1/photos/${profile.photoId}` : null);

  return (
    <>
    <form method="post" encType="multipart/form-data" onChange={() => {
      setDirty(true);
      setResult((status) => status === "saved" ? undefined : status);
    }} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      // Do not serialize the browser's empty file placeholder as an upload.
      if (!fileInput.current?.files?.length) data.delete("photo");
      const input = profileSchema.safeParse({
        ...Object.fromEntries(data),
        eventTypes: data.getAll("eventTypes"),
        genres: data.getAll("genres"),
        customLinks: extractCustomLinks(data),
      });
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
          ) : (() => {
            const initials = artistInitials(profile.displayName);
            return (
              <span aria-hidden="true" className="monogram size-32 rounded-xl" data-len={Math.min(4, initials.length)}>
                <span>{initials}</span>
              </span>
            );
          })()}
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
            <input name="altText" required={Boolean(photoUrl)} maxLength={250} defaultValue={profile.altText ?? ""} {...noPasswordManager} />
          </label>
          <div className="grid gap-3 border-t border-rule pt-5">
            <h3 className="font-bold">{t(isPublic ? "published" : "draft")}</h3>
            <ul className="list-inside list-disc text-sm text-muted marker:text-accent">
              {!profile.photoId && <li>{t("missingPhoto")}</li>}
              {!profile.bioRo && <li>{t("missingRo")}</li>}
              {!profile.bioEn && <li>{t("missingEn")}</li>}
            </ul>
            {canPublish && (
              <button type="button" className="month-link w-fit" disabled={pending} onClick={() => {
                setResult(undefined);
                start(async () => {
                  const next = !isPublic;
                  const status = await toggleArtistVisibility(profile.id, revision.current, next).catch(() => "failed" as const);
                  if (status === "saved") {
                    revision.current += 1;
                    setIsPublic(next);
                  }
                  setResult(status);
                });
              }}>
                {t(isPublic ? "unpublish" : "publish")}
              </button>
            )}
            {isPublic && (
              <Link className="text-link w-fit" href={{ pathname: "/artists/[slug]", params: { slug: profile.slug } }}>
                {t("viewPublicProfile")} <span aria-hidden="true">↗</span>
              </Link>
            )}
          </div>
        </div>
        <div className="grid min-w-0 gap-7">
          <section className="grid gap-5">
            <h2>{t("details")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">{t("name")}
                <input name="displayName" defaultValue={profile.displayName} maxLength={100} required {...noPasswordManager} />
              </label>
              <label className="field">{t("city")}
                <input name="baseCity" defaultValue={profile.baseCity ?? ""} maxLength={120} autoComplete="off" {...noPasswordManager} />
              </label>
            </div>
            <label className="field">{t("artistType")}
              <select name="artistType" defaultValue={profile.artistType??""}>
                <option value="">—</option>
                {artistTypes.map(key=><option key={key} value={key}>{types(key)}</option>)}
              </select>
            </label>
            {canPublish && <label className="field">{t("featured")}
              <input type="number" min={1} max={9999} name="featuredRank" defaultValue={profile.featuredRank??""}/>
            </label>}
            <fieldset><legend>{t("suitable")}</legend><div className="flex flex-wrap gap-2">
              {eventTypes.map(type=><label key={type.id} className="genre"><input type="checkbox" name="eventTypes"
                defaultChecked={profile.eventTypes.includes(type.id)} value={type.id}/>{type.label}</label>)}
            </div></fieldset>
            <label className="field">{t("tagline",{locale:"RO"})}<input name="taglineRo" maxLength={180} defaultValue={profile.taglineRo}/></label>
            <label className="field">{t("tagline",{locale:"EN"})}<input name="taglineEn" maxLength={180} defaultValue={profile.taglineEn}/></label>
            <PhoneInput
              name="whatsappPhone"
              label={t("whatsappPhone")}
              countryCodeLabel={tb("countryCode")}
              locale={locale}
              defaultValue={profile.whatsappPhone ?? ""}
              ariaDescribedBy="whatsapp-hint"
            />
            <p id="whatsapp-hint" className="-mt-3 text-sm text-muted">{t("whatsappHint")}</p>
            <label className="field">{t("bioRo")}
              <textarea lang="ro" name="bioRo" rows={4} defaultValue={profile.bioRo} maxLength={5000} {...noPasswordManager} />
            </label>
            <label className="field">{t("bioEn")}
              <textarea lang="en" name="bioEn" rows={4} defaultValue={profile.bioEn} maxLength={5000} {...noPasswordManager} />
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
          <section className="grid gap-3">
            <h2>{t("bookingRules")}</h2>
            <label className="field max-w-xs">{t("minGigMinutes")}
              <select name="minGigMinutes" defaultValue={profile.minGigMinutes == null ? "" : String(profile.minGigMinutes)}
                aria-describedby="min-gig-hint">
                <option value="">{t("minGigDefault")}</option>
                {minGigMinuteOptions.map((minutes) => {
                  const hours = Math.floor(minutes / 60);
                  const rem = minutes % 60;
                  const label = hours && rem
                    ? tc("hoursMinutes", { hours, minutes: rem })
                    : hours ? tc("hours", { hours }) : tc("minutesOnly", { minutes });
                  return <option key={minutes} value={String(minutes)}>{label}</option>;
                })}
              </select>
            </label>
            <p id="min-gig-hint" className="-mt-1 text-sm text-muted">{t("minGigHint")}</p>
            <label className="field max-w-xs">{t("inquiryHours")}
              <select name="inquiryHours" defaultValue={profile.inquiryHours ?? ""} aria-describedby="inquiry-hint">
                <option value="">{t("inquiryDefault", { hours: profile.defaultInquiryHours })}</option>
                {requestWindows.map((hours) => (
                  <option key={hours} value={hours}>{tc("hours", { hours })}</option>
                ))}
              </select>
            </label>
            <p id="inquiry-hint" className="-mt-1 text-sm text-muted">{t("inquiryHint")}</p>
            <label className="genre w-fit">
              <input type="hidden" name="showGigCity" value="0" />
              <input type="checkbox" name="showGigCity" value="1" defaultChecked={profile.showGigCity} />
              {t("showGigCity")}
            </label>
            <label className="genre w-fit">
              <input type="hidden" name="notifyEmail" value="0" />
              <input type="checkbox" name="notifyEmail" value="1" defaultChecked={profile.notifyEmail} />
              {t("notifyEmail")}
            </label>
            <label className="genre w-fit">
              <input type="hidden" name="notifyWhatsapp" value="0" />
              <input type="checkbox" name="notifyWhatsapp" value="1" defaultChecked={profile.notifyWhatsapp} />
              {t("notifyWhatsapp")}
            </label>
            <p className="text-sm text-muted">{t("notifyWhatsappHint")}</p>
            <label className="genre w-fit">
              <input type="hidden" name="waitlistEnabled" value="0" />
              <input type="checkbox" name="waitlistEnabled" value="1" defaultChecked={profile.waitlistEnabled} />
              {t("waitlistEnabled")}
            </label>
          </section>
          <section className="grid gap-5">
            <h2>{t("links")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {linkKinds.map((kind) => (
                <label key={kind} className="field">
                  <span className="flex items-center gap-2"><SocialIcon kind={kind} className="size-5" />{t(kind)}</span>
                  <input type="url" name={kind} maxLength={2048} {...noPasswordManager}
                    defaultValue={profile.links.find((link) => link.kind === kind)?.url ?? ""} />
                </label>
              ))}
            </div>
            <div className="grid gap-3 border-t border-rule pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold tracking-wide text-muted uppercase">{t("customLinks")}</h3>
                {customRows.length < maxCustomLinks && (
                  <button
                    type="button"
                    className="text-link text-sm"
                    onClick={() => {
                      const key = `row-${nextCustomKey.current++}`;
                      setCustomRows((rows) => [...rows, { key, label: "", url: "" }]);
                      setDirty(true);
                    }}
                  >
                    + {t("addPlatform")}
                  </button>
                )}
              </div>
              {customRows.map((row) => (
                <div
                  key={row.key}
                  className="grid gap-3 rounded-xl border border-rule bg-paper/60 p-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] sm:items-end"
                >
                  <label className="field">{t("platformName")}
                    <input
                      name="customLinkLabel"
                      maxLength={40}
                      placeholder={t("platformNamePlaceholder")}
                      defaultValue={row.label}
                      {...noPasswordManager}
                    />
                  </label>
                  <label className="field">{t("platformUrl")}
                    <input
                      type="url"
                      name="customLinkUrl"
                      maxLength={2048}
                      placeholder="https://"
                      defaultValue={row.url}
                      {...noPasswordManager}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={t("removeLink")}
                    title={t("removeLink")}
                    onClick={() => {
                      setCustomRows((rows) => rows.filter((entry) => entry.key !== row.key));
                      setDirty(true);
                    }}
                    className="month-link min-h-[2.875rem] px-3 text-center text-sm"
                  >
                    ×
                  </button>
                </div>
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
    <GalleryEditor items={profile.gallery} dirty={dirty} pending={pending} onChange={(data,done) => {
      start(async () => {
        const saved = await galleryAction(profile.id, revision.current, data).catch(() => false);
        if (saved) revision.current++;
        done(saved);
      });
    }} />
    <details className="panel mt-6">
      <summary className="cursor-pointer font-bold">{t("previewSection")}</summary>
      <form
        className="mt-4 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPreviewNotice(null);
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const action = submitter?.name === "remove" ? "remove" : "set";
          const data = new FormData(e.currentTarget);
          data.set("action", action);
          if (action === "set") {
            const file = data.get("preview");
            if (!(file instanceof File) || !file.size || file.size > maxPreviewBytes) {
              setPreviewNotice("invalidPreview");
              return;
            }
          } else {
            data.delete("preview");
          }
          const formEl = e.currentTarget;
          start(async () => {
            const res = await previewAction(profile.id, revision.current, data).catch(() => ({
              ok: false as const,
              code: "failed" as const,
            }));
            if (res.ok) {
              revision.current += 1;
              setActivePreview(res.preview);
              setPreviewNotice("previewSaved");
              formEl.reset();
            } else {
              setPreviewNotice(res.code);
            }
          });
        }}
      >
        <fieldset disabled={dirty || pending} className="grid gap-3">
          <p className="text-sm text-muted">{t("previewHint")}</p>
          {activePreview && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-rule bg-paper/60 p-3">
              {activePreview.kind === "video_preview" ? (
                <video
                  controls
                  playsInline
                  preload="metadata"
                  src={`/api/v1/previews/${activePreview.id}`}
                  className="max-h-48 rounded-lg bg-black"
                />
              ) : (
                <audio
                  controls
                  preload="metadata"
                  src={`/api/v1/previews/${activePreview.id}`}
                  className="w-full max-w-sm"
                />
              )}
              <button type="submit" name="remove" formNoValidate className="text-link text-sm">
                {t("removePreview")}
              </button>
            </div>
          )}
          <label className="field">
            {t("choosePreview")}
            <input type="file" name="preview" accept={previewAccept} />
          </label>
          <button type="submit" name="set" className="secondary w-fit">
            {t("uploadPreview")}
          </button>
          {previewNotice && (
            <p role="status" className="notice">
              {t(previewNotice as "previewSaved")}
            </p>
          )}
        </fieldset>
      </form>
    </details>
    </>
  );
}
