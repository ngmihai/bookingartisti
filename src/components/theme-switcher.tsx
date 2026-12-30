"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { changeTheme } from "@/app/account-actions";

const icons = {
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
    </>
  ),
  dark: <path d="M20.7 14.1A9 9 0 0 1 9.9 3.3a9 9 0 1 0 10.8 10.8Z" />,
};

const subscribe = () => () => {};

export function ThemeSwitcher({ signedIn = false }: { signedIn?: boolean }) {
  const t = useTranslations("Theme");
  const { resolvedTheme, setTheme } = useTheme();
  const [saving, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  // The document is already themed by next-themes. Defer only the pressed
  // state, which the server cannot read from visitor localStorage.
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

  return (
    <div
      role="group"
      aria-label={t("label")}
      className="relative flex shrink-0 rounded-full bg-control p-0.5"
    >
      {(["light", "dark"] as const).map((key) => (
        <button
          key={key}
          type="button"
          title={t(key)}
          aria-label={t(key)}
          aria-pressed={mounted && resolvedTheme === key}
          disabled={saving}
          onClick={() => {
            if (!signedIn) return setTheme(key);
            startTransition(async () => {
              const saved = await changeTheme(key).catch(() => false);
              setFailed(!saved);
              if (saved) setTheme(key);
            });
          }}
          className="grid size-11 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:text-ink aria-pressed:bg-ink aria-pressed:text-paper"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
          >
            {icons[key]}
          </svg>
        </button>
      ))}
      {failed && (
        <span role="alert" className="absolute top-full right-0 w-48 text-right text-sm">
          {t("error")}
        </span>
      )}
    </div>
  );
}
