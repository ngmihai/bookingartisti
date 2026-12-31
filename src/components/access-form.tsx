"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { openLoginLink, requestLink } from "@/app/account-actions";
import { noPasswordManager } from "@/form-attrs";
import { getPathname } from "@/i18n/navigation";

export function AccessForm() {
  const t = useTranslations("Portal");
  const [result, submit, pending] = useActionState(async (_: string, form: FormData) => {
    try {
      return await requestLink(form);
    } catch {
      return "failed" as const;
    }
  }, "");

  return (
    <form action={submit} className="access-form mx-auto grid w-full max-w-md gap-4">
      <div className="grid gap-4">
        <h1 className="public-title">{t("login")}<span className="text-accent">.</span></h1>
        <p className="text-pretty text-muted">{t("loginHint")}</p>
      </div>
      <label className="field">
        {t("email")}
        <input name="email" type="email" autoComplete="email" required maxLength={254} {...noPasswordManager} />
      </label>
      <button className="primary" disabled={pending}>{t(pending ? "working" : "emailLink")}</button>
      {result && <p role="status" className="notice">{t(result)}</p>}
    </form>
  );
}

type Verification =
  | { state: "checking" | "failed" }
  | Exclude<Awaited<ReturnType<typeof openLoginLink>>, { state: "signedIn" }>;

export function VerifyLogin() {
  const t = useTranslations("Portal");
  const locale = useLocale();
  const [result, setResult] = useState<Verification>({ state: "checking" });
  const [pending, setPending] = useState(false);
  const openedToken = useRef<string | null>(null);
  const busy = useRef(false);
  const verify = useCallback(async (intent: "open" | "confirm") => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      // Confirm only the link we inspected, even if the URL changes before a click.
      const token = openedToken.current;
      if (token !== window.location.hash.slice(1)) {
        window.location.reload();
        return;
      }
      const next = token ? await openLoginLink(token, intent) : { state: "expired" } as const;
      if (next.state === "signedIn") {
        window.location.replace(next.resume ?? getPathname({ locale, href: "/dashboard" }));
        return;
      }
      setResult(next);
    } catch {
      setResult({ state: "failed" });
    }
    busy.current = false;
    setPending(false);
  }, [locale]);

  useEffect(() => {
    // Don't redeem during prerender or submit twice under React Strict Mode.
    const start = () => {
      if (openedToken.current !== null || document.visibilityState !== "visible") return;
      openedToken.current = window.location.hash.slice(1);
      void verify("open");
    };
    start();
    document.addEventListener("visibilitychange", start);
    // A different fragment is a different request. Discard any previous approval UI.
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    return () => {
      document.removeEventListener("visibilitychange", start);
      window.removeEventListener("hashchange", reload);
    };
  }, [verify]);

  if (result.state === "checking") {
    return <p role="status" className="mx-auto mt-6 text-muted">{t("checkingLink")}</p>;
  }

  const login = getPathname({ locale, href: "/login" });
  return (
    <section className="access-form mx-auto grid w-full max-w-md gap-4" aria-live="polite">
      {result.state === "confirm" ? (
        <>
          <h1 className="public-title">{t(result.switching ? "switchAccount" : "confirm")}<span className="text-accent">.</span></h1>
          <div className="grid gap-2">
            <p className="flex items-center gap-2 font-semibold">
              <svg aria-hidden="true" className="size-5 shrink-0 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                <rect x="2" y="4" width="20" height="16" rx="3" />
                <path d="m3 6 9 7 9-7" />
              </svg>
              <bdi className="min-w-0 wrap-anywhere">{result.email}</bdi>
            </p>
            <p className="text-pretty text-muted">{t(result.switching ? "switchHint" : "confirmHint")}</p>
          </div>
          <button type="button" className="primary mt-2" disabled={pending} onClick={() => verify("confirm")}>
            {t(pending ? "working" : result.switching ? "switchAction" : "continue")}
          </button>
          <a className="text-link inline-flex min-h-11 items-center justify-self-center" href={login}>
            {t("anotherLink")}
          </a>
        </>
      ) : (
        <>
          <h1 className="public-title">{t(result.state === "expired" ? "invalidLink" : "login")}<span className="text-accent">.</span></h1>
          <p role="alert" className="text-pretty text-muted">{t(result.state)}</p>
          <a href={login} className="primary mt-2 text-center">{t("anotherLink")}</a>
        </>
      )}
    </section>
  );
}
