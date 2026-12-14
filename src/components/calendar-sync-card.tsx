"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { revokeIcsTokenAction, rotateIcsTokenAction } from "@/app/account-actions";

export function CalendarSyncCard({
  artistId,
  initialHasToken,
}: {
  artistId: string;
  initialHasToken: boolean;
}) {
  const t = useTranslations("Portal");
  const [hasToken, setHasToken] = useState(initialHasToken);
  const [freshLinks, setFreshLinks] = useState<{ feedUrl: string; webcalUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function handleRotate() {
    setStatusMessage(null);
    setCopied(false);
    start(async () => {
      const res = await rotateIcsTokenAction(artistId).catch(() => ({ ok: false as const, code: "failed" as const }));
      if (res.ok) {
        setHasToken(true);
        setFreshLinks({ feedUrl: res.feedUrl, webcalUrl: res.webcalUrl });
      } else {
        setStatusMessage(t(res.code === "forbidden" ? "forbidden" : "failed"));
      }
    });
  }

  function handleRevoke() {
    setStatusMessage(null);
    setCopied(false);
    start(async () => {
      const res = await revokeIcsTokenAction(artistId).catch(() => ({ ok: false as const, code: "failed" as const }));
      if (res.ok) {
        setHasToken(false);
        setFreshLinks(null);
        setStatusMessage(t("calendarRevoked"));
      } else {
        setStatusMessage(t(res.code === "forbidden" ? "forbidden" : "failed"));
      }
    });
  }

  return (
    <section className="panel mt-10 grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{t("calendarSync")}</h2>
        <span className="status-badge" data-status={hasToken ? "available" : "unavailable"}>
          {t(hasToken ? "calendarActive" : "calendarInactive")}
        </span>
      </div>
      <p className="max-w-2xl text-sm text-muted">{t("calendarSyncHint")}</p>

      {freshLinks && (
        <div className="grid gap-3 rounded-xl border border-rule bg-paper p-4">
          <p className="text-xs font-semibold text-accent">{t("calendarOneTimeNotice")}</p>
          <code className="block break-all rounded-lg border border-rule bg-surface p-3 text-xs">
            {freshLinks.feedUrl}
          </code>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="primary text-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(freshLinks.feedUrl).then(() => setCopied(true)).catch(() => {});
              }}
            >
              {copied ? t("calendarCopied") : t("calendarCopy")}
            </button>
            <a href={freshLinks.webcalUrl} className="month-link inline-flex items-center">
              {t("calendarWebcal")} ↗
            </a>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="month-link" disabled={pending} onClick={handleRotate}>
          {pending ? t("working") : t(hasToken ? "calendarRotate" : "calendarGenerate")}
        </button>
        {hasToken && (
          <button type="button" className="text-link text-muted hover:text-ink" disabled={pending} onClick={handleRevoke}>
            {t("calendarRevoke")}
          </button>
        )}
      </div>

      {statusMessage && <p role="status" className="notice">{statusMessage}</p>}
    </section>
  );
}
