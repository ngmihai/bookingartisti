"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { inspectWaitlistWithdrawAction, withdrawWaitlistAction } from "@/app/booking-actions";
import { Link } from "@/i18n/navigation";
import { formatSlotSummary } from "@/server/booking/whatsapp";

type InspectResult = NonNullable<Awaited<ReturnType<typeof inspectWaitlistWithdrawAction>>>;

export function WaitlistWithdrawPanel() {
  const t = useTranslations("Waitlist");
  const tc = useTranslations("Catalogue");
  const tb = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";

  const [token, setToken] = useState("");
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "invalid" }
    | { kind: "ready"; info: InspectResult }
    | { kind: "done"; artistSlug: string }
  >({ kind: "loading" });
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
      const info = await inspectWaitlistWithdrawAction(raw);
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
        <h1 className="text-2xl font-bold tracking-tight">{t("withdrawTitle")}</h1>
        <p className="text-muted">{t("withdrawInvalid")}</p>
        <Link className="text-link w-fit" href="/artists">← {tc("title")}</Link>
      </div>
    );
  }

  if (state.kind === "done") {
    return (
      <div className="panel mx-auto max-w-xl grid gap-4">
        <h1 className="text-2xl font-bold tracking-tight">{t("withdrawnHeading")}</h1>
        <Link className="text-link w-fit" href={{ pathname: "/artists/[slug]", params: { slug: state.artistSlug } }}>
          ← {tb("backToArtist")}
        </Link>
      </div>
    );
  }

  const { info } = state;
  const canWithdraw = info.status === "waiting" || info.status === "offered";

  return (
    <div className="panel mx-auto max-w-xl grid gap-5">
      <div>
        <p className="text-xs font-bold tracking-widest text-muted uppercase">{info.artistName}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t("withdrawTitle")}</h1>
      </div>
      <p className="font-semibold">
        {formatSlotSummary({ eventDate: info.eventDate, start: info.start, end: info.end }, locale)}
      </p>
      {!canWithdraw ? (
        <p className="text-sm text-muted">{t("withdrawInvalid")}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t("withdrawSubtitle")}</p>
          <button
            type="button"
            className="primary w-full sm:w-fit"
            disabled={pending}
            onClick={() => {
              start(async () => {
                const res = await withdrawWaitlistAction(token);
                if (res.ok) setState({ kind: "done", artistSlug: info.artistSlug });
                else setState({ kind: "invalid" });
              });
            }}
          >
            {pending ? tb("submitting") : t("withdrawButton")}
          </button>
        </>
      )}
    </div>
  );
}
