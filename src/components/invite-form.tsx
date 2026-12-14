"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inviteArtist, resendInvite } from "@/app/account-actions";
import { inviteSchema } from "@/artist-schema";
import { noPasswordManager } from "@/form-attrs";

export function InviteForm() {
  const t = useTranslations("Portal");
  const language = useTranslations("Language");
  const locale = useLocale();
  const [result, setResult] = useState<Awaited<ReturnType<typeof inviteArtist>>>();
  const [pending, start] = useTransition();
  return (
    <form method="post" className="panel grid gap-5" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      if (!inviteSchema.safeParse(Object.fromEntries(data)).success) return setResult("invalid");
      setResult(undefined);
      start(async () => {
        const status = await inviteArtist(data).catch(() => "failed" as const);
        setResult(status);
        if (status === "invited") form.reset();
      });
    }}>
      <h2>{t("invite")}</h2>
      <p className="text-sm text-muted">{t("inviteHint")}</p>
      <label className="field">{t("name")}<input name="displayName" required maxLength={100} {...noPasswordManager} /></label>
      <label className="field">{t("email")}<input name="email" type="email" required maxLength={254} {...noPasswordManager} /></label>
      <label className="field">{t("slug")}
        <input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} aria-describedby="slug-hint" {...noPasswordManager} />
      </label>
      <p id="slug-hint" className="-mt-3 text-xs text-muted">{t("slugHint")}</p>
      <label className="field">{t("mailLanguage")}
        <select name="locale" defaultValue={locale}>
          <option value="ro">{language("ro")}</option>
          <option value="en">{language("en")}</option>
        </select>
      </label>
      <button className="primary" disabled={pending}>{t(pending ? "working" : "sendInvite")}</button>
      {result && <p className="notice" role="status">{t(result)}</p>}
    </form>
  );
}

export function ResendButton({ id }: { id: string }) {
  const t = useTranslations("Portal");
  const [result, setResult] = useState<Awaited<ReturnType<typeof resendInvite>>>();
  const [pending, start] = useTransition();
  return (
    <div className="max-w-44 text-right">
      <button className="text-link" disabled={pending} onClick={() => start(async () => {
        setResult(await resendInvite(id).catch(() => "failed" as const));
      })}>{t(pending ? "working" : "resend")}</button>
      {result && <p role="status" className="mt-1 text-sm">{t(result)}</p>}
    </div>
  );
}
