"use client";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ask } from "@/server/ask/service";
import { ArtistSearch, type SearchProps } from "./artist-search";
import { ArtistCard } from "./artist-card";
import { TurnstileWidget } from "./turnstile-widget";

export function ArtistAsk(props: SearchProps) {
  const t = useTranslations("Ask"),
    s = useTranslations("Search"),
    locale = useLocale();
  const [mode, setMode] = useState<"search" | "ask" | "failed">("ask");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [challenge, setChallenge] = useState(0);
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof ask>>>();
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const retry = useRef<{ date?: string; city?: string }>({});
  async function run(change: { date?: string; city?: string } = {}) {
    if (pending || !form.current) return;
    retry.current = change;
    setPending(true);
    try {
      const turnstileToken = new FormData(form.current).get("cf-turnstile-response") ?? undefined;
      const res = await fetch("/api/v1/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale, message, previous: answer?.filters, ...change, turnstileToken }),
        signal: AbortSignal.timeout(7500),
      });
      const data = await res.json();
      if (data.error === "challenge" && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
        setChallenge((c) => c + 1);
        return;
      }
      if (!res.ok) throw new Error();
      setChallenge(0);
      setAnswer(data);
      setMessage("");
      retry.current = {};
    } catch {
      setMode("failed");
    } finally {
      setPending(false);
    }
  }
  if (mode !== "ask")
    return (
      <>
        {mode === "failed" && (
          <p role="alert" className="mb-4">
            {t("failed")}
          </p>
        )}
        <ArtistSearch {...props} filters={answer?.filters} />
        <button type="button" className="text-link mt-3 min-h-11" onClick={() => setMode("ask")}>
          {t("back")}
        </button>
      </>
    );
  const date = answer?.filters.date;
  return (
    <>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void run(retry.current);
        }}
        className="rounded-2xl border border-rule bg-surface p-5 sm:p-7"
      >
        <label className="block text-xl font-bold">
          {t("label")}
          <textarea
            ref={input}
            rows={2}
            maxLength={600}
            required={!challenge}
            value={message}
            placeholder={t("placeholder")}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                form.current?.requestSubmit();
              }
            }}
            className="mt-4 block w-full resize-y rounded-xl border border-outline bg-paper p-3 text-base font-normal"
          />
        </label>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(["wedding", "party", "baptism", "corporate"] as const).map((k) => (
              <button
                type="button"
                className="genre min-h-11 cursor-pointer"
                key={k}
                disabled={pending}
                onClick={() => {
                  setMessage(t(`${k}Prompt`));
                  setAnswer(undefined);
                  input.current?.focus();
                }}
              >
                {t(k)}
              </button>
            ))}
          </div>
          <button className="primary" type="submit" disabled={pending}>
            {pending ? s("busy") : t("go")} →
          </button>
        </div>
        {challenge > 0 && (
          <>
            <p role="alert">{t("challenge")}</p>
            <TurnstileWidget siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} resetKey={challenge} />
          </>
        )}
        <p className="mt-3 text-sm text-muted">{t("privacy")}</p>
      </form>
      <button type="button" className="text-link mt-2 min-h-11" onClick={() => setMode("search")}>
        {t("search")}
      </button>
      {answer && (
        <section className="mt-6">
          <h2 aria-live="polite" className="text-xl font-medium">
            {t(answer.reply, {
              date: date
                ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Bucharest" }).format(
                    new Date(date),
                  )
                : "",
            })}
          </h2>
          <div className="my-5 flex flex-wrap gap-4">
            <label className="genre min-h-11">
              {t("date")}{" "}
              <input
                type="date"
                disabled={pending}
                {...props.limits}
                value={date ?? ""}
                onChange={(e) => {
                  if (e.target.value && e.target.validity.valid) void run({ date: e.target.value });
                }}
              />
            </label>
            {!answer.filters.city && (
              <button
                className="genre min-h-11 cursor-pointer"
                disabled={pending}
                onClick={() => run({ city: "București" })}
              >
                {t("bucharest")}
              </button>
            )}
          </div>
          <div className="roster">
            {answer.items.map((a) => (
              <ArtistCard
                key={a.slug}
                artist={a}
                city={answer.filters.city}
                eventType={answer.filters.eventType}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
