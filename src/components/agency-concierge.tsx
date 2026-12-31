"use client";

import { OverlayClose } from "@/components/ui/overlay-close";
import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { submitConciergeRequestAction } from "@/app/concierge-actions";
import { noPasswordManager } from "@/form-attrs";
import { PhoneInput } from "./phone-input";
import { TurnstileWidget } from "./turnstile-widget";
import { DatePicker } from "./ui/date-picker";

export function AgencyConcierge({
  defaultDate = "",
  defaultLocation = "",
  whatsappPhone,
  turnstileSiteKey = "",
  dateLimits,
  buttonClassName = "secondary inline-flex min-h-11 items-center gap-1.5 text-sm",
}: {
  defaultDate?: string;
  defaultLocation?: string;
  whatsappPhone?: string | null;
  turnstileSiteKey?: string;
  dateLimits?: { min: string; max: string };
  buttonClassName?: string;
}) {
  const t = useTranslations("Concierge");
  const tb = useTranslations("Booking");
  const s = useTranslations("Search");
  const locale = useLocale() as "ro" | "en";

  const dialogRef = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState(defaultDate);
  const [location, setLocation] = useState(defaultLocation);
  const [sent, setSent] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [pending, start] = useTransition();

  function openModal() {
    setSent(false);
    setErrorKey(null);
    setDate(defaultDate);
    setLocation(defaultLocation);
    dialogRef.current?.showModal();
  }

  function closeModal() {
    dialogRef.current?.close();
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorKey(null);
    const data = new FormData(event.currentTarget);
    const payload = {
      clientName: String(data.get("clientName") ?? ""),
      clientEmail: String(data.get("clientEmail") ?? ""),
      clientPhone: String(data.get("clientPhone") ?? ""),
      eventDate: date,
      location,
      details: String(data.get("details") ?? ""),
      locale,
      website: String(data.get("website") ?? "") || undefined,
      turnstileToken: String(data.get("cf-turnstile-response") ?? "") || undefined,
    };

    start(async () => {
      const result = await submitConciergeRequestAction(payload);
      if (result.ok) {
        setSent(true);
        return;
      }
      setResetKey((k) => k + 1);
      if (result.code === "rate_limited") setErrorKey("rateLimited");
      else if (result.code === "bot_check_failed") setErrorKey("botCheckFailed");
      else if (result.code === "invalid_input") setErrorKey("invalidInput");
      else setErrorKey("failed");
    });
  }

  const digits = (whatsappPhone ?? "").replace(/\D/g, "");
  const whatsappMessage = [
    locale === "en"
      ? "Hello! I'm looking for available artist recommendations on BookingArtisti."
      : "Bună ziua! Caut recomandări de artiști disponibili pe BookingArtisti.",
    defaultDate ? (locale === "en" ? `Date: ${defaultDate}` : `Data: ${defaultDate}`) : null,
    defaultLocation ? (locale === "en" ? `Location: ${defaultLocation}` : `Locație: ${defaultLocation}`) : null,
  ]
    .filter(Boolean)
    .join("\n");
  const whatsappHref =
    digits.length >= 8 && digits.length <= 15
      ? `https://wa.me/${digits}?text=${encodeURIComponent(whatsappMessage)}`
      : null;

  return (
    <>
      <button type="button" onClick={openModal} className={buttonClassName}>
        {t("cta")} <span aria-hidden="true">→</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-label={t("modalTitle")}
        onClick={(event) => {
          if (event.target === dialogRef.current) closeModal();
        }}
        className="m-auto w-full max-w-lg rounded-t-3xl border border-rule bg-surface p-5 text-ink shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[1px] max-sm:mb-0 max-sm:rounded-b-none sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold tracking-tight">{t("modalTitle")}</h2>
          <OverlayClose onClose={closeModal} />
        </div>
        <p className="mt-1 text-sm text-muted">{t("modalHint")}</p>

        {sent ? (
          <div role="status" className="mt-5 grid gap-3 rounded-xl border border-[var(--available-line)] bg-[var(--available-bg)] p-4">
            <p className="font-bold text-ink">{t("sentTitle")}</p>
            <p className="text-sm text-muted">{t("sentHint")}</p>
            <button type="button" onClick={closeModal} className="primary mt-2 w-fit text-sm">
              {t("close")}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 grid gap-3.5">
            <fieldset disabled={pending} className="grid gap-3.5">
              <div className="grid gap-3.5 sm:grid-cols-2">
                <div className="field">
                  <span>{t("when")}</span>
                  <DatePicker
                    variant="field"
                    name="eventDate"
                    label={t("when")}
                    value={date}
                    min={dateLimits?.min}
                    max={dateLimits?.max}
                    placeholder={s("pickDate")}
                    clearLabel={s("clearDate")}
                    nextSaturdayLabel={s("nextSaturday")}
                    onChange={setDate}
                  />
                </div>
                <label className="field">
                  {t("where")}
                  <input
                    name="location"
                    maxLength={120}
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    {...noPasswordManager}
                  />
                </label>
              </div>

              <label className="field">
                {t("details")}
                <textarea
                  name="details"
                  required
                  minLength={5}
                  maxLength={1200}
                  rows={3}
                  placeholder={t("detailsPlaceholder")}
                  {...noPasswordManager}
                />
              </label>

              <label className="field">
                {tb("name")}
                <input name="clientName" required minLength={2} maxLength={120} autoComplete="name" {...noPasswordManager} />
              </label>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="field">
                  {tb("email")}
                  <input type="email" name="clientEmail" required maxLength={254} autoComplete="email" {...noPasswordManager} />
                </label>
                <PhoneInput
                  name="clientPhone"
                  label={tb("phone")}
                  countryCodeLabel={tb("countryCode")}
                  locale={locale}
                  required
                />
              </div>

              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp-field" />
              {turnstileSiteKey && <TurnstileWidget siteKey={turnstileSiteKey} resetKey={resetKey} />}

              {errorKey && (
                <p role="alert" className="text-sm font-semibold text-alert">
                  {errorKey === "botCheckFailed" || errorKey === "invalidInput"
                    ? tb(errorKey as "invalidInput")
                    : t(errorKey as "failed")}
                </p>
              )}

              <div className="mt-1 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <button type="submit" className="primary w-full sm:flex-1">
                  {pending ? t("submitting") : t("submit")}
                </button>
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="secondary inline-flex min-h-11 w-full items-center justify-center text-sm sm:w-auto"
                  >
                    {t("whatsappDirect")}
                  </a>
                )}
              </div>
            </fieldset>
          </form>
        )}
      </dialog>
    </>
  );
}
