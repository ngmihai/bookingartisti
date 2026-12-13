"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { inspectWaitlistVerifyAction, verifyWaitlistAction } from "@/app/booking-actions";
import { Link } from "@/i18n/navigation";
import { formatSlotSummary } from "@/server/booking/whatsapp";

type InspectResult = NonNullable<Awaited<ReturnType<typeof inspectWaitlistVerifyAction>>>;

export function WaitlistVerifyPanel() {
  const t = useTranslations("Waitlist");
  const tc = useTranslations("Catalogue");
  const tb = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";

  const [token, setToken] = useState("");
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "invalid" }
    | { kind: "ready"; info: InspectResult }
    | { kind: "verified"; artistSlug: string; aheadCount: number }
  >({ kind: "loading" });
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let active = true;
    async function load() {
      const raw = window.location.hash.replace(/^#/, "").trim();
      if (!raw) {
        if (active) setState({ kind: "invalid" });
        return;
      }
      if (active) setToken(raw);
      const info = await inspectWaitlistVerifyAction(raw);
      if (!active) return;
      if (!info) setState({ kind: "invalid" });
      else setState({ kind: "ready", info });
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  if (state.kind === "loading") {
    return <div className="panel mx-auto max-w-xl"><p className="text-muted">{tb("loading")}</p></div>;
  }

  if (state.kind === "invalid") {
    return (
      <div className="panel mx-auto max-w-xl grid gap-4">
        <h1 className="text-2xl font-bold tracking-tight">{t("verifyTitle")}</h1>
        <p className="text-muted">{t("verifyInvalid")}</p>
        <Link className="text-link w-fit" href="/artists">← {tc("title")}</Link>
      </div>
    );
  }

  if (state.kind === "verified") {
    return (
      <div className="panel mx-auto max-w-xl grid gap-4">
        <h1 className="text-2xl font-bold tracking-tight">{t("verifiedHeading")}</h1>
        <p className="text-muted">{t("verifiedSubtitle")}</p>
        <p role="status" className="count-badge w-fit">{tc("queueCount", { count: state.aheadCount })}</p>
        <Link className="text-link w-fit" href={{ pathname: "/artists/[slug]", params: { slug: state.artistSlug } }}>
          ← {tb("backToArtist")}
        </Link>
      </div>
    );
  }

  const { info } = state;
  const blocked = info.expired || (info.status !== "waiting" && info.status !== "offered");

  return (
    <div className="panel mx-auto max-w-xl grid gap-5">
      <div>
        <p className="text-xs font-bold tracking-widest text-muted uppercase">{info.artistName}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t("verifyTitle")}</h1>
      </div>
      <p className="font-semibold">
        {formatSlotSummary({ eventDate: info.eventDate, start: info.start, end: info.end }, locale)}
      </p>
      {info.alreadyVerified ? (
        <p role="status" className="font-semibold">{t("verifiedHeading")}</p>
      ) : blocked ? (
        <p role="alert" className="text-sm font-semibold text-accent">{t("verifyInvalid")}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t("verifySubtitle")}</p>
          {errorKey && <p role="alert" className="text-sm font-semibold text-accent">{t(errorKey as "verifyInvalid")}</p>}
          <button
            type="button"
            className="primary w-full sm:w-fit"
            disabled={pending}
            onClick={() => {
              setErrorKey(null);
              start(async () => {
                const res = await verifyWaitlistAction(token);
                if (res.ok) {
                  setState({ kind: "verified", artistSlug: res.artistSlug, aheadCount: res.aheadCount });
                } else {
                  setErrorKey("verifyInvalid");
                }
              });
            }}
          >
            {pending ? t("verifying") : t("verifyButton")}
          </button>
        </>
      )}
    </div>
  );
}
