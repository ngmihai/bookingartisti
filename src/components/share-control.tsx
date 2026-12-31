"use client";

import { OverlayClose } from "@/components/ui/overlay-close";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { SocialIcon } from "./social-icons";

function ShareIcon({ className = "size-4 shrink-0" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="18" cy="5" r="2.75" />
      <circle cx="6" cy="12" r="2.75" />
      <circle cx="18" cy="19" r="2.75" />
      <path d="m8.4 13.4 7.2 4.2M15.6 6.4 8.4 10.6" />
    </svg>
  );
}

function CopyIcon({ className = "size-4 shrink-0" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </svg>
  );
}

function CheckIcon({ className = "size-4 shrink-0 text-accent" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function ShareControl({ title, shareText, url }: { title: string; shareText: string; url: string }) {
  const t = useTranslations("Share");
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState("");
  const [status, setStatus] = useState<
    "copied" | "copiedInstagram" | "copyError" | "nativeError" | "localFacebook" | null
  >(null);
  const canShare = !!target && typeof navigator.share === "function";
  const local = !!target && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(target).hostname);
  const message = encodeURIComponent(`${shareText}\n${target}`);
  const link = encodeURIComponent(target);
  const text = encodeURIComponent(shareText);
  const destinations = {
    whatsapp: `https://wa.me/?text=${message}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${link}`,
    telegram: `https://t.me/share/url?url=${link}&text=${text}`,
    x: `https://twitter.com/intent/tweet?text=${text}&url=${link}`,
    email: `mailto:?subject=${encodeURIComponent(title)}&body=${message}`,
  };

  function show() {
    setStatus(null);
    setTarget(new URL(url, window.location.origin).href);
    dialog.current?.showModal();
  }

  async function copy(instagram = false) {
    try {
      await navigator.clipboard.writeText(target);
      setStatus(instagram ? "copiedInstagram" : "copied");
    } catch {
      setStatus("copyError");
    }
  }

  async function share() {
    try {
      await navigator.share({ text: shareText, url: target });
      dialog.current?.close();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("nativeError");
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-bold hover:bg-control"
      >
        <ShareIcon />
        {t("button")}
      </button>
      <dialog
        ref={dialog}
        className="share-sheet"
        aria-label={title}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="share-content">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold tracking-tight [overflow-wrap:anywhere]">{title}</h2>
            <OverlayClose onClose={() => dialog.current?.close()} />
          </div>
          <button
            type="button"
            onClick={() => copy()}
            className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-control text-sm font-bold hover:bg-ink hover:text-paper"
          >
            {status === "copied" ? <CheckIcon /> : <CopyIcon />}
            {t(status === "copied" ? "copied" : "copy")}
          </button>
          <div className="share-apps">
            {(["whatsapp", "instagram", "facebook", "telegram", "x", "email"] as const).map((id) =>
              id === "instagram" ? (
                <button key={id} type="button" onClick={() => (canShare ? share() : copy(true))}>
                  <SocialIcon kind={id} />
                  {t(id)}
                </button>
              ) : (
                <a
                  key={id}
                  href={destinations[id]}
                  target={id === "email" ? undefined : "_blank"}
                  rel="noopener noreferrer"
                  title={id === "facebook" ? t(local ? "localFacebook" : "facebookHint") : undefined}
                  onClick={(event) => {
                    if (id === "facebook" && local) {
                      event.preventDefault();
                      setStatus("localFacebook");
                    } else {
                      dialog.current?.close();
                    }
                  }}
                >
                  <SocialIcon kind={id} />
                  {t(id)}
                </a>
              ),
            )}
          </div>
          {canShare && (
            <button
              type="button"
              onClick={share}
              className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 border-t border-rule text-sm font-bold hover:underline"
            >
              <ShareIcon />
              {t("moreApps")}
            </button>
          )}
          <p role="status" className="text-center text-sm text-muted">
            {status && t(status)}
          </p>
          {status === "copyError" && (
            <input
              aria-label={t("copy")}
              readOnly
              value={target}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-2 min-h-11 w-full rounded-lg bg-paper px-2 text-base"
            />
          )}
        </div>
      </dialog>
    </>
  );
}
