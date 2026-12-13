"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { recordWhatsAppClickAction } from "@/app/booking-actions";

export function ShareViewActions({
  token, whatsappUrl, shareUrl, initialClicked,
}: {
  token: string;
  whatsappUrl: string | null;
  shareUrl: string;
  initialClicked: boolean;
}) {
  const t = useTranslations("Booking");
  const [clicked, setClicked] = useState(initialClicked);
  const [copied, setCopied] = useState(false);

  return (
    <div className="grid gap-3">
      {whatsappUrl && (
        <div className="grid gap-2">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="primary inline-flex w-fit items-center gap-2 text-center"
            onClick={() => {
              setClicked(true);
              void recordWhatsAppClickAction(token);
            }}
          >
            {t("whatsappCta")} <span aria-hidden="true">↗</span>
          </a>
          <p className="text-xs text-muted">{t("whatsappHint")}</p>
          {clicked && <p className="text-xs font-semibold text-muted">{t("whatsappOpened")}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="month-link"
          onClick={() => {
            void navigator.clipboard?.writeText(shareUrl).then(() => setCopied(true)).catch(() => {});
          }}
        >
          {copied ? t("copied") : t("copyLink")}
        </button>
      </div>
    </div>
  );
}
