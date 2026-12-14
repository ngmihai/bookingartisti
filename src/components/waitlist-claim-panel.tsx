"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { claimWaitlistOfferAction, inspectWaitlistClaimAction } from "@/app/booking-actions";
import { Link, useRouter } from "@/i18n/navigation";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import type { EventTypeOption } from "./availability-calendar";
import { saveRecentShare } from "./recent-shares";

type InspectResult = NonNullable<Awaited<ReturnType<typeof inspectWaitlistClaimAction>>>;

export function WaitlistClaimPanel({ eventTypes }: { eventTypes: readonly EventTypeOption[] }) {
  const t = useTranslations("Waitlist");
  const tb = useTranslations("Booking");
  const tc = useTranslations("Catalogue");
  const locale = useLocale() as "ro" | "en";
  const router = useRouter();

  const [token, setToken] = useState("");
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "invalid" }
    | { kind: "ready"; info: InspectResult }
  >({ kind: "loading" });
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, startSubmit] = useTransition();

  useEffect(() => {
    let active = true;
    async function load() {
      const raw = window.location.hash.replace(/^#/, "").trim();
      if (!raw) {
        if (active) setState({ kind: "invalid" });
        return;
      }
      if (active) setToken(raw);
      const info = await inspectWaitlistClaimAction(raw);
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
        <h1 className="text-2xl font-bold tracking-tight">{t("claimTitle")}</h1>
        <p className="text-muted">{t("claimInvalid")}</p>
        <Link className="text-link w-fit" href="/artists">← {tc("title")}</Link>
      </div>
    );
  }

  const { info } = state;

  function handleClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorKey(null);
    const form = new FormData(event.currentTarget);
    const payload = {
      eventTypeId: String(form.get("eventTypeId") ?? ""),
      locationCity: String(form.get("locationCity") ?? ""),
      locationVenue: String(form.get("locationVenue") ?? ""),
      message: String(form.get("message") ?? ""),
    };
    startSubmit(async () => {
      const res = await claimWaitlistOfferAction(token, payload);
      if (res.ok) {
        saveRecentShare({
          reference: res.reference,
          shareToken: res.shareToken,
          artistName: info.artistName,
          createdAt: new Date().toISOString(),
        });
        router.push({ pathname: "/booking/[token]", params: { token: res.shareToken } });
        return;
      }
      if (res.code === "expired") setErrorKey("claimExpired");
      else if (res.code === "not_found" || res.code === "invalid_state") setErrorKey("claimInvalid");
      else setErrorKey("invalidInput");
    });
  }

  return (
    <div className="panel mx-auto max-w-xl grid gap-5">
      <div>
        <p className="text-xs font-bold tracking-widest text-muted uppercase">{info.artistName}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t("claimTitle")}</h1>
      </div>

      <div className="grid gap-1.5 border-y border-rule py-4 text-sm">
        <p className="font-semibold">
          {formatSlotSummary({ eventDate: info.eventDate, start: info.start, end: info.end }, locale)}
        </p>
        {info.claimExpiresAt && !info.expired && (
          <p className="text-xs text-muted">
            {t("claimHoldUntil", { date: formatBucharestDateTime(new Date(info.claimExpiresAt), locale) })}
          </p>
        )}
      </div>

      {info.expired ? (
        <div className="grid gap-3">
          <p role="alert" className="text-sm font-semibold text-accent">{t("claimExpired")}</p>
          <Link className="text-link w-fit" href={{ pathname: "/artists/[slug]", params: { slug: info.artistSlug } }}>
            ← {tb("backToArtist")}
          </Link>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={handleClaim}>
          <p className="text-sm text-muted">{t("claimSubtitle")}</p>
          <fieldset disabled={submitting} className="grid gap-3.5">
            <label className="field">
              {tb("eventType")}
              <select name="eventTypeId" required defaultValue={eventTypes[0]?.id ?? ""}>
                {eventTypes.map((type) => (
                  <option key={type.id} value={type.id}>{type.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              {tb("city")}
              <input name="locationCity" required minLength={2} maxLength={120} autoComplete="off"
                data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" />
            </label>
            <label className="field">
              {tb("venue")}
              <input name="locationVenue" maxLength={200} autoComplete="off"
                data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" />
            </label>
            <label className="field">
              {tb("message")}
              <textarea name="message" rows={2} maxLength={2000}
                data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" />
            </label>
            {errorKey && (
              <p role="alert" className="text-sm font-semibold text-accent">
                {errorKey === "invalidInput" ? tb("invalidInput") : t(errorKey as "claimExpired")}
              </p>
            )}
            <button type="submit" className="primary mt-1 w-full" disabled={submitting}>
              {submitting ? t("claiming") : t("claimButton")}
            </button>
          </fieldset>
        </form>
      )}
    </div>
  );
}
