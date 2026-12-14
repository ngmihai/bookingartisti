"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  cancelBookingAction,
  confirmBookingAction,
  declineBookingAction,
  extendHoldAction,
  markAvansPaidAction,
  rotateShareTokenAction,
} from "@/app/booking-actions";
import { useRouter } from "@/i18n/navigation";
import { noPasswordManager } from "@/form-attrs";
import { formatBucharestDateTime } from "@/server/booking/whatsapp";

export function BookingManage({
  bookingId,
  status,
  isAdmin,
  defaultFeeMinor,
  defaultAvansMinor,
  defaultCurrency,
  shareLastViewedAt,
}: {
  bookingId: string;
  status: string;
  isAdmin: boolean;
  defaultFeeMinor: number | null;
  defaultAvansMinor: number | null;
  defaultCurrency: string | null;
  shareLastViewedAt: string | null;
}) {
  const t = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";
  const router = useRouter();
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [freshShareUrl, setFreshShareUrl] = useState<string | null>(null);

  const [feeMajor, setFeeMajor] = useState(defaultFeeMinor != null ? String(defaultFeeMinor / 100) : "");
  const [avansMajor, setAvansMajor] = useState(defaultAvansMinor != null ? String(defaultAvansMinor / 100) : "");
  const [currency, setCurrency] = useState<"RON" | "EUR">(defaultCurrency === "EUR" ? "EUR" : "RON");
  const [declineReason, setDeclineReason] = useState("");
  const [paymentRef, setPaymentRef] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [extraHours, setExtraHours] = useState("24");
  const [extendReason, setExtendReason] = useState("");

  function parseMinor(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : undefined;
  }

  function mapError(code: string) {
    if (code === "slot_taken") return t("errorSlotTaken");
    if (code === "expired") return t("errorExpired");
    if (code === "invalid_state") return t("errorInvalidState");
    if (code === "forbidden") return t("errorForbidden");
    return t("errorFailed");
  }

  const isActive = status === "inquiry" || status === "held" || status === "contract_signed";
  const canCancel = isActive || status === "confirmed";

  return (
    <div className="grid gap-5">
      {feedback && (
        <p role="status" className={feedback.kind === "error" ? "font-semibold text-accent" : "font-semibold"}>
          {feedback.text}
        </p>
      )}

      {status === "inquiry" && (
        <section className="panel grid gap-4">
          <h2>{t("confirmSection")}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="field">{t("feeOptional")}
              <input type="number" min="0" step="0.01" value={feeMajor} onChange={(e) => setFeeMajor(e.target.value)} {...noPasswordManager} />
            </label>
            <label className="field">{t("avansOptional")}
              <input type="number" min="0" step="0.01" value={avansMajor} onChange={(e) => setAvansMajor(e.target.value)} {...noPasswordManager} />
            </label>
            <label className="field">{t("currency")}
              <select value={currency} onChange={(e) => setCurrency(e.target.value === "EUR" ? "EUR" : "RON")}>
                <option value="RON">RON</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => {
                setFeedback(null);
                start(async () => {
                  const feeMinor = parseMinor(feeMajor);
                  const avansAmountMinor = parseMinor(avansMajor);
                  const res = await confirmBookingAction(bookingId, {
                    ...(feeMinor !== undefined ? { feeMinor } : {}),
                    ...(avansAmountMinor !== undefined ? { avansAmountMinor } : {}),
                    ...(feeMinor !== undefined || avansAmountMinor !== undefined ? { currency } : {}),
                  });
                  if (res.ok) {
                    setFeedback({ kind: "ok", text: t("saved") });
                    router.refresh();
                  } else {
                    setFeedback({ kind: "error", text: mapError(res.code) });
                  }
                });
              }}
            >
              {t("confirmBooking")}
            </button>
          </div>

          <div className="grid gap-3 border-t border-rule pt-4">
            <label className="field">{t("declineReason")}
              <input value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} maxLength={500} {...noPasswordManager} />
            </label>
            <button
              type="button"
              className="month-link w-fit"
              disabled={pending}
              onClick={() => {
                setFeedback(null);
                start(async () => {
                  const res = await declineBookingAction(bookingId, { reason: declineReason });
                  if (res.ok) {
                    setFeedback({ kind: "ok", text: t("saved") });
                    router.refresh();
                  } else {
                    setFeedback({ kind: "error", text: mapError(res.code) });
                  }
                });
              }}
            >
              {t("declineBooking")}
            </button>
          </div>
        </section>
      )}

      {status === "contract_signed" && (
        <section className="panel grid gap-4">
          <h2>{t("markAvansPaid")}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="field">{t("avansOptional")}
              <input type="number" min="0" step="0.01" value={avansMajor} onChange={(e) => setAvansMajor(e.target.value)} {...noPasswordManager} />
            </label>
            <label className="field">{t("currency")}
              <select value={currency} onChange={(e) => setCurrency(e.target.value === "EUR" ? "EUR" : "RON")}>
                <option value="RON">RON</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
            <label className="field">{t("paymentRef")}
              <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} maxLength={120} {...noPasswordManager} />
            </label>
          </div>
          <button
            type="button"
            className="primary w-fit"
            disabled={pending}
            onClick={() => {
              setFeedback(null);
              start(async () => {
                const amountMinor = parseMinor(avansMajor);
                const res = await markAvansPaidAction(bookingId, {
                  ...(amountMinor !== undefined ? { amountMinor, currency } : {}),
                  providerRef: paymentRef,
                });
                if (res.ok) {
                  setFeedback({ kind: "ok", text: t("saved") });
                  router.refresh();
                } else {
                  setFeedback({ kind: "error", text: mapError(res.code) });
                }
              });
            }}
          >
            {t("markAvansPaid")}
          </button>
        </section>
      )}

      {isAdmin && isActive && (
        <section className="panel grid gap-3">
          <h2>{t("extendHold")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="field">{t("extraHours")}
              <input type="number" min="1" max="168" value={extraHours} onChange={(e) => setExtraHours(e.target.value)} {...noPasswordManager} />
            </label>
            <label className="field">{t("extendReason")}
              <input value={extendReason} onChange={(e) => setExtendReason(e.target.value)} maxLength={500} {...noPasswordManager} />
            </label>
          </div>
          <button
            type="button"
            className="month-link w-fit"
            disabled={pending || extendReason.trim().length < 3}
            onClick={() => {
              setFeedback(null);
              start(async () => {
                const res = await extendHoldAction(bookingId, {
                  extraHours: Number(extraHours),
                  reason: extendReason,
                });
                if (res.ok) {
                  setExtendReason("");
                  setFeedback({ kind: "ok", text: t("saved") });
                  router.refresh();
                } else {
                  setFeedback({ kind: "error", text: mapError(res.code) });
                }
              });
            }}
          >
            {t("extendHold")}
          </button>
        </section>
      )}

      <section className="panel grid gap-3">
        <h2>{t("shareLinkSection")}</h2>
        <p className="text-sm text-muted">
          {shareLastViewedAt
            ? t("lastViewed", { date: formatBucharestDateTime(new Date(shareLastViewedAt), locale) })
            : t("neverViewed")}
        </p>
        <button
          type="button"
          className="month-link w-fit"
          disabled={pending}
          onClick={() => {
            setFeedback(null);
            start(async () => {
              const res = await rotateShareTokenAction(bookingId);
              if (res.ok) {
                setFreshShareUrl(res.shareUrl);
                setFeedback({ kind: "ok", text: t("saved") });
              } else {
                setFeedback({ kind: "error", text: mapError(res.code) });
              }
            });
          }}
        >
          {t("rotateShareLink")}
        </button>
        {freshShareUrl && (
          <p className="break-all text-sm">
            <strong>{t("newShareLink")}:</strong>{" "}
            <a className="text-link" href={freshShareUrl}>{freshShareUrl}</a>
          </p>
        )}
      </section>

      {canCancel && (
        <section className="panel grid gap-3">
          <h2>{t("cancelBooking")}</h2>
          <label className="field">{t("cancelReason")}
            <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={500} {...noPasswordManager} />
          </label>
          <button
            type="button"
            className="month-link w-fit"
            disabled={pending}
            onClick={() => {
              setFeedback(null);
              start(async () => {
                const res = await cancelBookingAction(bookingId, { reason: cancelReason });
                if (res.ok) {
                  setFeedback({ kind: "ok", text: t("saved") });
                  router.refresh();
                } else {
                  setFeedback({ kind: "error", text: mapError(res.code) });
                }
              });
            }}
          >
            {t("cancelBooking")}
          </button>
        </section>
      )}
    </div>
  );
}
