"use client";

import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ask } from "@/server/ask/service";
import { AgencyConcierge } from "./agency-concierge";
import { ArtistCard } from "./artist-card";
import type { SearchProps } from "./artist-search";
import { TurnstileWidget } from "./turnstile-widget";
import { DatePicker } from "./ui/date-picker";

export function ArtistAsk({ limits }: Pick<SearchProps, "limits">) {
  const t = useTranslations("Ask");
  const s = useTranslations("Search");
  const locale = useLocale();
  const [failed, setFailed] = useState(false);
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
    setFailed(false);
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
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const date = answer?.filters.date;

  return (
    <>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void run(retry.current);
        }}
        className="mt-4"
      >
        <div className="ask-bar">
          <label className="ask-input-wrap">
            <span className="finder-label text-muted">{t("label")}</span>
            <textarea
              ref={input}
              rows={1}
              maxLength={600}
              required={!challenge}
              value={message}
              placeholder={t("placeholder")}
              onChange={(e) => {
                retry.current = {};
                setMessage(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  form.current?.requestSubmit();
                }
              }}
              className="mt-0.5 block w-full resize-none bg-transparent text-base font-normal text-ink placeholder:text-muted focus:outline-none focus-visible:outline-none"
            />
          </label>
          <button className="ask-submit" type="submit" disabled={pending}>
            {pending ? s("busy") : t("go")} <span aria-hidden="true">→</span>
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-1">
          <div className="ask-examples flex flex-wrap gap-2">
            {(["wedding", "party", "baptism", "corporate"] as const).map((k) => (
              <button
                type="button"
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-rule bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink hover:bg-control disabled:opacity-50"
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
          <p className="text-xs text-muted">{t("privacy")}</p>
        </div>

        {failed && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-alert/40 bg-[color-mix(in_srgb,var(--color-alert)_10%,var(--color-surface))] px-4 py-3 text-sm font-semibold text-alert"
          >
            {t("failed")}
          </p>
        )}

        {challenge > 0 && (
          <div className="mt-3 grid gap-2 rounded-xl border border-rule bg-surface p-4">
            <p role="alert" className="text-sm font-semibold">{t("challenge")}</p>
            <TurnstileWidget siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} resetKey={challenge} />
          </div>
        )}
      </form>

      {answer && (
        <section className="mt-8 rounded-2xl border border-rule bg-surface p-5 sm:p-6">
          <h2 aria-live="polite" className="text-xl font-bold tracking-tight">
            {t(answer.reply, {
              date: date
                ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Bucharest" }).format(
                    new Date(date),
                  )
                : "",
            })}
          </h2>
          <div className="my-4 flex flex-wrap items-center gap-2.5">
            <DatePicker
              variant="pill"
              label={t("date")}
              disabled={pending}
              value={date ?? ""}
              min={limits.min}
              max={limits.max}
              placeholder={t("date")}
              clearLabel={s("clearDate")}
              nextSaturdayLabel={s("nextSaturday")}
              onChange={(nextDate) => {
                void run({ date: nextDate });
              }}
            />
            {!answer.filters.city && (
              <button
                type="button"
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-rule bg-paper px-4 py-2 text-sm font-semibold transition-colors hover:border-ink hover:bg-control"
                disabled={pending}
                onClick={() => run({ city: "București" })}
              >
                {t("bucharest")}
              </button>
            )}
            {(answer.reply === "empty" || answer.reply === "closed") && (
              <AgencyConcierge
                defaultDate={date ?? ""}
                defaultLocation={answer.filters.city ?? ""}
                dateLimits={limits}
                turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""}
                buttonClassName="primary inline-flex min-h-11 items-center gap-1.5 text-sm"
              />
            )}
          </div>
          <div className="roster mt-6">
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
