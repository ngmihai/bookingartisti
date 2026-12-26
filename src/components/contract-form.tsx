"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { signContractAction } from "@/app/booking-actions";
import type { ContractFieldSpec } from "@/booking-schema";
import { noPasswordManager } from "@/form-attrs";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";

type ContractProps = {
  token: string;
  reference: string;
  artistName: string;
  eventType: string;
  locationCity: string;
  status: string;
  expired: boolean;
  expiresAt: string | null;
  slots: { eventDate: string; start: number; end: number }[];
  paymentInstructions: string;
  template: { id: string; contentHash: string; key: string; version: number; body: string };
  fields: ContractFieldSpec[];
  prefill: Record<string, string>;
  signedContract: { id: string; signedAt: string | null; pdfSha256: string | null; downloadPath: string } | null;
};

export function ContractForm(props: ContractProps) {
  const t = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";
  const [signed, setSigned] = useState(props.signedContract);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (signed) {
    return (
      <div className="mx-auto max-w-2xl grid gap-6">
        <div className="panel grid gap-4">
          <p className="text-xs font-bold tracking-widest text-muted uppercase">{props.reference}</p>
          <h1 className="text-3xl font-bold tracking-tight">{t("signedHeading")}</h1>
          <p className="text-muted">{t("signedSubtitle")}</p>
          <a href={signed.downloadPath} className="primary w-fit">
            {t("downloadPdf")}
          </a>
        </div>
        <div className="panel grid gap-2">
          <h2 className="text-lg font-bold tracking-tight">{t("paymentHeading")}</h2>
          <p className="text-pretty">{props.paymentInstructions}</p>
          {props.expiresAt && (
            <p className="text-sm font-semibold text-muted">
              {t("deadline")}: {formatBucharestDateTime(new Date(props.expiresAt), locale)}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (props.expired || props.status !== "held") {
    return (
      <div className="panel mx-auto max-w-2xl grid gap-3">
        <p className="text-xs font-bold tracking-widest text-muted uppercase">{props.reference}</p>
        <h1 className="text-2xl font-bold tracking-tight">{t("contractTitle")}</h1>
        <p className="text-muted">
          {props.expired ? t("contractExpired") : t(`statuses.${props.status as "held"}`)}
        </p>
      </div>
    );
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorKey(null);
    const data = new FormData(event.currentTarget);
    const fields: Record<string, string> = {};
    for (const spec of props.fields) {
      fields[spec.key] = String(data.get(`field_${spec.key}`) ?? "");
    }
    const payload = {
      templateId:props.template.id, reviewedHash:props.template.contentHash,
      fields,
      acceptTerms: data.get("acceptTerms") === "on",
      confirmAccuracy: data.get("confirmAccuracy") === "on",
      confirmPrivacy: data.get("confirmPrivacy") === "on",
    };

    start(async () => {
      const result = await signContractAction(props.token, payload);
      if (result.ok) {
        setSigned({
          id: result.contractId,
          signedAt: new Date().toISOString(),
          pdfSha256: result.pdfSha256,
          downloadPath: result.downloadPath,
        });
        return;
      }
      if (result.code === "expired") setErrorKey("contractExpired");
      else if (result.code === "invalid_input") setErrorKey("contractInvalid");
      else setErrorKey("errorFailed");
    });
  }

  return (
    <div className="mx-auto max-w-3xl grid gap-6">
      <div className="panel grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold tracking-widest text-muted uppercase">{props.reference}</p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">{t("contractTitle")}</h1>
          </div>
          <span className="count-badge">{t("templateMeta", { key: props.template.key, version: props.template.version })}</span>
        </div>
        <p className="text-muted">{t("contractSubtitle")}</p>
        <dl className="grid gap-3 border-t border-rule pt-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("artist")}</dt>
            <dd className="mt-0.5 font-semibold">{props.artistName}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("event")}</dt>
            <dd className="mt-0.5 font-semibold">{props.eventType || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("city")}</dt>
            <dd className="mt-0.5 font-semibold">{props.locationCity}</dd>
          </div>
        </dl>
        <div className="border-t border-rule pt-4">
          <h2 className="text-xs font-bold tracking-wide text-muted uppercase">{t("schedule")}</h2>
          <ul className="mt-1.5 grid gap-1">
            {props.slots.map((slot, index) => (
              <li key={index} className="font-semibold">{formatSlotSummary(slot, locale)}</li>
            ))}
          </ul>
          {props.expiresAt && (
            <p className="mt-2 text-xs text-muted">
              {t("deadline")}: {formatBucharestDateTime(new Date(props.expiresAt), locale)}
            </p>
          )}
        </div>
      </div>

      <section className="panel grid gap-3">
        <h2 className="text-lg font-bold tracking-tight">{t("termsHeading")}</h2>
        <div className="max-h-72 overflow-y-auto rounded-xl border border-rule bg-paper p-4 text-sm leading-relaxed whitespace-pre-line">
          {props.template.body}
        </div>
      </section>

      <form className="panel grid gap-5" onSubmit={handleSubmit}>
        <h2 className="text-lg font-bold tracking-tight">{t("detailsHeading")}</h2>
        <fieldset disabled={pending} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {props.fields.map((spec) => (
              <label key={spec.key} className="field">
                {spec.labels[locale]}
                {spec.type === "textarea" ? (
                  <textarea
                    name={`field_${spec.key}`}
                    required={spec.required}
                    maxLength={spec.maxLength}
                    defaultValue={props.prefill[spec.key] ?? ""}
                    rows={3}
                    {...noPasswordManager}
                  />
                ) : (
                  <input
                    type={spec.type}
                    name={`field_${spec.key}`}
                    required={spec.required}
                    maxLength={spec.maxLength}
                    pattern={spec.pattern}
                    defaultValue={props.prefill[spec.key] ?? ""}
                    {...noPasswordManager}
                  />
                )}
              </label>
            ))}
          </div>

          <div className="grid gap-3 border-t border-rule pt-4">
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" name="acceptTerms" required className="mt-1 size-4 shrink-0" />
              <span>{t("acceptTerms")}</span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" name="confirmAccuracy" required className="mt-1 size-4 shrink-0" />
              <span>{t("confirmAccuracy")}</span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" name="confirmPrivacy" required className="mt-1 size-4 shrink-0" />
              <span>{t("confirmPrivacy")}</span>
            </label>
          </div>

          {errorKey && (
            <p role="alert" className="text-sm font-semibold text-accent">{t(errorKey as "errorFailed")}</p>
          )}

          <button type="submit" className="primary w-fit" disabled={pending}>
            {pending ? t("signing") : t("signButton")}
          </button>
        </fieldset>
      </form>
    </div>
  );
}
