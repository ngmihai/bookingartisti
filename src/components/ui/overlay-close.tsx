"use client";

import { useTranslations } from "next-intl";

export function OverlayClose({ onClose, label }: { onClose: () => void; label?: string }) {
  const t = useTranslations("Overlay");
  return (
    <button
      type="button"
      aria-label={label ?? t("close")}
      onClick={onClose}
      className="-mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink hover:bg-control"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );
}
