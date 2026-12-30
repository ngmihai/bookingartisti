"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { confirmLink, requestLink } from "@/app/account-actions";
import { noPasswordManager } from "@/form-attrs";
import { getPathname } from "@/i18n/navigation";

export function AccessForm({ verify = false }: { verify?: boolean }) {
  const t = useTranslations("Portal");
  const locale = useLocale();
  const [result, submit, pending] = useActionState(async (_: string, form: FormData) => {
    try {
      if (!verify) return await requestLink(form);
      const valid = await confirmLink(window.location.hash.slice(1));
      if (!valid) return "expired";
      window.location.replace(typeof valid==="string"?valid:getPathname({ locale, href: "/dashboard" }));
      return "";
    } catch {
      return "failed";
    }
  }, "");

  return (
    <form action={submit} className="access-form grid w-full max-w-md gap-6 text-left">
      <div className="eyebrow"><span className="status-dot" />{t("access")}</div>
      <h1>{t(verify ? "confirm" : "login")}<span className="text-accent">.</span></h1>
      <p className="text-muted">{t(verify ? "confirmHint" : "loginHint")}</p>
      {!verify && (
        <label className="field">
          {t("email")}
          <input name="email" type="email" autoComplete="email" required maxLength={254} {...noPasswordManager} />
        </label>
      )}
      <button className="primary" disabled={pending}>{t(pending ? "working" : verify ? "continue" : "emailLink")}</button>
      {result && <p role="status" className="notice">{t(result)}</p>}
      {verify && <a className="text-link" href={getPathname({ locale, href: "/login" })}>{t("anotherLink")}</a>}
    </form>
  );
}
