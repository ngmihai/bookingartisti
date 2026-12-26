"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { reviewAction } from "@/app/agency-actions";
export function AgencyReview({ id, digest, contacts }: { id: string; digest: string; contacts: boolean }) {
  const [state, action, busy] = useActionState(reviewAction, { status: "idle" });
  const t = useTranslations("Agency"),
    b = useTranslations("Booking");
  if (state.status === "approved" || state.status === "rejected")
    return (
      <div role="status">
        {t(state.status)}
        {state.shareUrl && (
          <a href={state.shareUrl} className="text-link ml-4" referrerPolicy="no-referrer">
            {t("link")}
          </a>
        )}
      </div>
    );
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="digest" value={digest} />
      {contacts && (
        <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
          <label className="field">
            {b("name")}
            <input name="clientName" required minLength={2} maxLength={120} />
          </label>
          <label className="field">
            {b("email")}
            <input type="email" name="clientEmail" required />
          </label>
          <label className="field">
            {b("phone")}
            <input type="tel" name="clientPhone" required minLength={7} maxLength={32} />
          </label>
          <label className="field">
            {b("venue")}
            <input name="locationVenue" maxLength={200} />
          </label>
        </fieldset>
      )}
      <p>{t("warning")}</p>
      {state.status === "failed" && <p role="alert">{t("failed")}</p>}
      <div className="flex flex-wrap gap-3">
        <button name="decision" value="reject" disabled={busy} className="secondary" formNoValidate>
          {t("reject")}
        </button>
        <button name="decision" value="approve" disabled={busy} className="primary">
          {t("approve")}
        </button>
      </div>
    </form>
  );
}
