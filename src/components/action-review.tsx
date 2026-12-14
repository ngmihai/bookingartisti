"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { executeActionTokenAction, inspectActionTokenAction } from "@/app/booking-actions";
import { noPasswordManager } from "@/form-attrs";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";

type ReviewData = NonNullable<Awaited<ReturnType<typeof inspectActionTokenAction>>>;

export function ActionReview() {
  const t = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";
  const [token, setToken] = useState("");
  const [state, setState] = useState<"loading" | "invalid" | "ready" | "confirmed" | "declined" | "error">("loading");
  const [data, setData] = useState<ReviewData | null>(null);
  const [reason, setReason] = useState("");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let active = true;
    async function load() {
      const raw = window.location.hash.slice(1).trim();
      if (!raw) {
        if (active) setState("invalid");
        return;
      }
      const info = await inspectActionTokenAction(raw);
      if (!active) return;
      if (!info) {
        setState("invalid");
        return;
      }
      setToken(raw);
      setData(info);
      setState("ready");
    }
    void load();
    return () => { active = false; };
  }, []);

  if (state === "loading") {
    return <div className="panel mx-auto max-w-xl"><p className="text-muted">{t("loading")}</p></div>;
  }

  if (state === "invalid" || !data) {
    return (
      <div className="panel mx-auto max-w-xl">
        <h1 className="text-2xl font-bold tracking-tight">{t("actionTitle")}</h1>
        <p className="mt-3 text-muted">{t("actionInvalid")}</p>
      </div>
    );
  }

  if (state === "confirmed" || state === "declined") {
    return (
      <div className="panel mx-auto max-w-xl grid gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{data.reference}</h1>
        <p role="status" className="font-semibold">
          {state === "confirmed" ? t("actionDoneConfirmed") : t("actionDoneDeclined")}
        </p>
      </div>
    );
  }

  const isConfirm = data.purpose === "artist_confirm";
  const blocked = data.alreadyUsed || data.expired || data.status !== "inquiry";

  return (
    <div className="panel mx-auto max-w-xl grid gap-5">
      <div>
        <p className="text-xs font-bold tracking-widest text-muted uppercase">{data.reference}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">
          {isConfirm ? t("confirmHeading") : t("declineHeading")}
        </h1>
      </div>

      <dl className="grid gap-3 border-t border-rule pt-4 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold text-muted uppercase">{t("artist")}</dt>
          <dd className="mt-0.5 font-semibold">{data.artistName}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted uppercase">{t("clientLabel")}</dt>
          <dd className="mt-0.5 font-semibold">{data.clientName}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted uppercase">{t("event")}</dt>
          <dd className="mt-0.5 font-semibold">{data.eventType || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted uppercase">{t("city")}</dt>
          <dd className="mt-0.5 font-semibold">{data.locationCity}</dd>
        </div>
      </dl>

      <div className="border-t border-rule pt-4">
        <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("schedule")}</h2>
        <ul className="mt-1.5 grid gap-1">
          {data.slots.map((slot, index) => (
            <li key={index} className="font-semibold">{formatSlotSummary(slot, locale)}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          {t("deadline")}: {formatBucharestDateTime(new Date(data.expiresAt), locale)}
        </p>
      </div>

      {data.message && (
        <div className="border-t border-rule pt-4">
          <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("messageLabel")}</h2>
          <p className="mt-1 text-pretty">{data.message}</p>
        </div>
      )}

      {blocked ? (
        <p role="status" className="border-t border-rule pt-4 font-semibold text-muted">
          {data.alreadyUsed ? t("actionAlreadyUsed") : data.expired ? t("actionExpired") : t(`statuses.${data.status}`)}
        </p>
      ) : (
        <div className="grid gap-4 border-t border-rule pt-4">
          {!isConfirm && (
            <label className="field">{t("declineReason")}
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} {...noPasswordManager} />
            </label>
          )}
          {errorCode && <p role="alert" className="text-sm font-semibold text-accent">{t(errorCode as "errorFailed")}</p>}
          <button
            type="button"
            className="primary w-fit"
            disabled={pending}
            onClick={() => {
              setErrorCode(null);
              start(async () => {
                const res = await executeActionTokenAction(token, isConfirm ? "confirm" : "decline", reason);
                if (res.ok) {
                  setState(isConfirm ? "confirmed" : "declined");
                } else {
                  setErrorCode(res.code === "expired" ? "errorExpired" : res.code === "slot_taken" ? "errorSlotTaken" : "errorFailed");
                }
              });
            }}
          >
            {isConfirm ? t("confirmButton") : t("declineButton")}
          </button>
        </div>
      )}
    </div>
  );
}
