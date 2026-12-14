"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { overrideWaitlistAction } from "@/app/booking-actions";
import { noPasswordManager } from "@/form-attrs";

export function WaitlistOverrideButton({ entryId }: { entryId: string }) {
  const t = useTranslations("Waitlist");
  const tb = useTranslations("Booking");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <div className="grid gap-1.5">
        <button type="button" className="month-link w-fit" onClick={() => setOpen(true)}>
          {t("overrideButton")}
        </button>
        {feedback && (
          <p role="status" className={`text-xs font-semibold ${feedback.kind === "error" ? "text-accent" : "text-muted"}`}>
            {feedback.text}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="grid gap-2.5 sm:max-w-sm"
      onSubmit={(event) => {
        event.preventDefault();
        setFeedback(null);
        start(async () => {
          const res = await overrideWaitlistAction(entryId, { reason });
          if (res.ok) {
            setFeedback({ kind: "ok", text: t("overrideSuccess") });
            setOpen(false);
            setReason("");
            router.refresh();
          } else {
            const msg = res.code === "slot_taken" ? t("overrideOverlap")
              : res.code === "forbidden" ? tb("errorForbidden")
              : tb("errorFailed");
            setFeedback({ kind: "error", text: msg });
          }
        });
      }}
    >
      <label className="field">
        {t("overrideReason")}
        <input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          minLength={3}
          maxLength={500}
          {...noPasswordManager}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="primary text-sm" disabled={pending}>
          {pending ? tb("submitting") : t("overrideButton")}
        </button>
        <button type="button" className="month-link" disabled={pending} onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      {feedback && (
        <p role="alert" className="text-xs font-semibold text-accent">{feedback.text}</p>
      )}
    </form>
  );
}
