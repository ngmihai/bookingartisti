"use client";

import { Temporal } from "@js-temporal/polyfill";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { submitInquiryAction } from "@/app/booking-actions";
import { Link, useRouter } from "@/i18n/navigation";
import { isNextLocalDay, slotChoices } from "@/server/booking/choices";
import type { DateStatus, Interval } from "@/server/booking/intervals";

export type PublicDay = {
  date: string;
  status: DateStatus;
  free: Interval[];
  cities: string[];
};

export type SelectedInterval = {
  eventDate: string;
  start: number;
  end: number;
};

export type EventTypeOption = {
  id: string;
  key: string;
  label: string;
};

const zone = "Europe/Bucharest";
const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const statuses = ["available", "partial", "pending", "unavailable"] as const;

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={direction === "left" ? "M15 18l-6-6 6-6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

export function AvailabilityCalendar({
  slug, month, today, days, stepMinutes, minMinutes, previousMonth, nextMonth, eventTypes, turnstileSiteKey,
}: {
  slug: string;
  month: string;
  today: string;
  days: PublicDay[];
  stepMinutes: number;
  minMinutes: number;
  previousMonth: string | null;
  nextMonth: string | null;
  eventTypes: readonly EventTypeOption[];
  turnstileSiteKey?: string;
}) {
  const t = useTranslations("Catalogue");
  const tb = useTranslations("Booking");
  const locale = useLocale() as "ro" | "en";
  const router = useRouter();
  const [active, setActive] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { start: number; end: number }>>({});
  const [selected, setSelected] = useState<Record<string, SelectedInterval>>({});
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, startSubmit] = useTransition();
  const details = useRef<HTMLDivElement>(null);
  const step = stepMinutes * 60_000;
  const minimum = minMinutes * 60_000;
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false });
  const monthName = new Intl.DateTimeFormat(locale, { timeZone: zone, month: "long", year: "numeric" });
  const longDay = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long" });
  const atNoon = (date: string) => Temporal.PlainDate.from(date).toPlainDateTime("12:00")
    .toZonedDateTime(zone).epochMilliseconds;
  const heading = monthName.format(atNoon(`${month}-01`));
  const offset = Temporal.PlainDate.from(days[0].date).dayOfWeek - 1;
  const open = days.find((day) => day.date === active);
  const selectedEntries = Object.entries(selected).sort(([, a], [, b]) => a.start - b.start);

  function clock(instant: number, eventDate: string) {
    const label = time.format(instant);
    return isNextLocalDay(instant, eventDate) ? t("nextDayTime", { time: label }) : label;
  }

  function range(start: number, end: number, eventDate: string) {
    return t("timeRange", { start: clock(start, eventDate), end: clock(end, eventDate) });
  }

  function duration(ms: number) {
    const total = Math.round(ms / 60_000);
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (hours && minutes) return t("hoursMinutes", { hours, minutes });
    return hours ? t("hours", { hours }) : t("minutesOnly", { minutes });
  }

  function draftFor(date: string, window: Interval) {
    const choices = slotChoices(window, step, minimum);
    const key = `${date}:${window.start}`;
    const current = drafts[key] ?? selected[key];
    const start = choices.find((choice) => choice.start === current?.start) ?? choices[0];
    const ends = start?.ends ?? [];
    const end = current?.end != null && ends.includes(current.end) ? current.end : ends.at(-1);
    return { key, choices, start, ends, end };
  }

  function choose(date: string) {
    setActive(date);
    // On narrow screens the details card sits below the calendar; bring it into view.
    requestAnimationFrame(() => {
      if (!window.matchMedia("(max-width: 1023px)").matches) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      details.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    });
  }

  function handleInquirySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorKey(null);
    const form = new FormData(event.currentTarget);
    const payload = {
      artistSlug: slug,
      slots: selectedEntries.map(([, slot]) => slot),
      clientName: String(form.get("clientName") ?? ""),
      clientEmail: String(form.get("clientEmail") ?? ""),
      clientPhone: String(form.get("clientPhone") ?? ""),
      eventTypeId: String(form.get("eventTypeId") ?? ""),
      locationCity: String(form.get("locationCity") ?? ""),
      locationVenue: String(form.get("locationVenue") ?? ""),
      message: String(form.get("message") ?? ""),
      locale,
      turnstileToken: String(form.get("cf-turnstile-response") ?? "") || undefined,
    };

    startSubmit(async () => {
      const result = await submitInquiryAction(payload);
      if (result.ok) {
        router.push({ pathname: "/booking/[token]", params: { token: result.shareToken } });
        return;
      }
      const map: Record<string, string> = {
        slot_taken: "slotTaken",
        too_many_holds: "tooManyHolds",
        bot_check_failed: "botCheckFailed",
        invalid_input: "invalidInput",
        invalid_slot: "invalidInput",
        invalid_event_type: "invalidInput",
      };
      setErrorKey(map[result.code] ?? "failed");
    });
  }

  const monthLink = (target: string) => ({ pathname: "/artists/[slug]", params: { slug }, query: { month: target } }) as const;

  return (
    <section aria-labelledby="availability-title">
      <h2 id="availability-title" className="text-2xl font-bold tracking-tight sm:text-3xl">{t("sectionTitle")}</h2>
      <p className="mt-2 max-w-xl text-muted">{t("sectionHint")}</p>

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] lg:gap-8">
        <div role="group" aria-label={t("calendar")} className="panel">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold tracking-tight capitalize sm:text-xl">{heading}</h3>
            <div className="flex gap-2">
              {previousMonth ? (
                <Link scroll={false} className="icon-button" href={monthLink(previousMonth)}
                  aria-label={t("previous")} title={t("previous")}>
                  <Chevron direction="left" />
                </Link>
              ) : <span className="icon-button" aria-hidden="true" data-disabled="true"><Chevron direction="left" /></span>}
              {nextMonth ? (
                <Link scroll={false} className="icon-button" href={monthLink(nextMonth)}
                  aria-label={t("next")} title={t("next")}>
                  <Chevron direction="right" />
                </Link>
              ) : <span className="icon-button" aria-hidden="true" data-disabled="true"><Chevron direction="right" /></span>}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-7 gap-1.5 text-center text-xs font-semibold tracking-wide text-muted uppercase">
            {weekdays.map((day) => (
              <abbr key={day} title={t(day)} className="py-1 no-underline">{t(`weekdaysShort.${day}`)}</abbr>
            ))}
          </div>
          <div className="mt-1.5 grid grid-cols-7 gap-1.5">
            {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} aria-hidden="true" />)}
            {days.map((day) => {
              const number = Temporal.PlainDate.from(day.date).day;
              const hasSelection = selectedEntries.some(([, item]) => item.eventDate === day.date);
              return (
                <button key={day.date} type="button" className="day" data-status={day.status}
                  data-active={active === day.date || undefined}
                  data-today={day.date === today || undefined}
                  data-selected={hasSelection || undefined}
                  aria-current={day.date === today ? "date" : undefined}
                  disabled={day.status === "unavailable"}
                  aria-pressed={active === day.date} aria-label={`${number} ${t(day.status)}`}
                  onClick={() => choose(day.date)}>
                  <span className="day-number">{number}</span>
                  <span className="day-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>

          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2.5 border-t border-rule pt-4 text-sm" aria-label={t("legend")}>
            {statuses.map((status) => (
              <li key={status} className="flex items-center gap-2">
                <span className="legend-swatch" data-status={status} aria-hidden="true" />
                {t(status)}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{t("timezone")}</p>
        </div>

        <div className="grid gap-5 lg:sticky lg:top-6">
          <div ref={details} className="panel scroll-mt-6">
            {!open ? (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="size-9 text-muted" fill="none"
                  stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
                  <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
                </svg>
                <p className="max-w-[18rem] text-muted">{t("pickDay")}</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h3 className="text-lg font-bold tracking-tight first-letter:uppercase">{longDay.format(atNoon(open.date))}</h3>
                  <span className="status-badge" data-status={open.status}>{t(open.status)}</span>
                </div>
                {open.cities.length > 0 && (
                  <p className="mt-2 text-sm text-muted">
                    {t("gigCities", { cities: new Intl.ListFormat(locale, { type: "conjunction" }).format(open.cities) })}
                  </p>
                )}
                {open.status === "pending" && <p className="mt-3 text-sm text-muted">{t("pendingHint")}</p>}
                {open.free.map((window) => {
                  const draft = draftFor(open.date, window);
                  if (!draft.start || draft.end == null) return null;
                  const start = draft.start.start;
                  const end = draft.end;
                  const saved = selected[draft.key];
                  const unchanged = saved?.start === start && saved.end === end;
                  return (
                    <div key={window.start} className="slot-picker mt-4 border-t border-rule pt-4">
                      <p className="text-sm font-semibold">{t("freeWindow", { range: range(window.start, window.end, open.date) })}</p>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <label className="field">{t("start")}
                          <select value={start} onChange={(event) => {
                            const nextStart = Number(event.target.value);
                            const next = draft.choices.find((choice) => choice.start === nextStart);
                            setDrafts((current) => ({
                              ...current, [draft.key]: { start: nextStart, end: next?.ends.at(-1) ?? nextStart },
                            }));
                          }}>
                            {draft.choices.map((choice) => (
                              <option key={choice.start} value={choice.start}>{clock(choice.start, open.date)}</option>
                            ))}
                          </select>
                        </label>
                        <label className="field">{t("end")}
                          <select value={end} onChange={(event) => {
                            setDrafts((current) => ({ ...current, [draft.key]: { start, end: Number(event.target.value) } }));
                          }}>
                            {draft.ends.map((option) => (
                              <option key={option} value={option}>{clock(option, open.date)}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <p className="mt-2 text-sm text-muted">{t("duration", { duration: duration(end - start) })}</p>
                      <button type="button" className="primary mt-3 w-full" disabled={unchanged} onClick={() => {
                        setErrorKey(null);
                        setSelected((current) => ({ ...current, [draft.key]: { eventDate: open.date, start, end } }));
                      }}>
                        {unchanged ? t("added") : saved ? t("update") : t("add")}
                      </button>
                    </div>
                  );
                })}
                {open.free.length > 0 && <p className="mt-4 text-xs text-muted">{t("requestNote")}</p>}
              </>
            )}
          </div>

          <div className="panel">
            <div role="status" aria-label={t("selection")}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-bold tracking-tight">{t("selection")}</h3>
                {selectedEntries.length > 0 && (
                  <span className="count-badge">{t("selectionCount", { count: selectedEntries.length })}</span>
                )}
              </div>
              {selectedEntries.length === 0 ? <p className="mt-2 text-sm text-muted">{t("none")}</p> : (
                <ul className="mt-2 divide-y divide-rule">
                  {selectedEntries.map(([key, interval]) => {
                    const label = longDay.format(atNoon(interval.eventDate));
                    const hours = range(interval.start, interval.end, interval.eventDate);
                    return (
                      <li key={key} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="font-semibold first-letter:uppercase">{label}</p>
                          <p className="text-sm text-muted">
                            {t("selectedSummary", { range: hours, duration: duration(interval.end - interval.start) })}
                          </p>
                        </div>
                        <button type="button" className="icon-button shrink-0"
                          aria-label={t("remove", { date: label, range: hours })} title={t("remove", { date: label, range: hours })}
                          onClick={() => setSelected((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== key)))}>
                          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor"
                            strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {selectedEntries.length > 0 && (
              <form className="mt-4 grid gap-3.5 border-t border-rule pt-4" onSubmit={handleInquirySubmit}>
                <div>
                  <h4 className="font-bold tracking-tight">{tb("formTitle")}</h4>
                  <p className="mt-1 text-xs text-muted">{tb("formHint")}</p>
                </div>
                <fieldset disabled={submitting} className="grid gap-3">
                  <label className="field">{tb("name")}
                    <input name="clientName" required minLength={2} maxLength={120} autoComplete="name" />
                  </label>
                  <label className="field">{tb("email")}
                    <input type="email" name="clientEmail" required maxLength={254} autoComplete="email" />
                  </label>
                  <label className="field">{tb("phone")}
                    <input type="tel" name="clientPhone" required minLength={7} maxLength={32} autoComplete="tel" />
                  </label>
                  <label className="field">{tb("eventType")}
                    <select name="eventTypeId" required defaultValue={eventTypes[0]?.id ?? ""}>
                      {eventTypes.map((type) => (
                        <option key={type.id} value={type.id}>{type.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">{tb("city")}
                    <input name="locationCity" required minLength={2} maxLength={120} />
                  </label>
                  <label className="field">{tb("venue")}
                    <input name="locationVenue" maxLength={200} />
                  </label>
                  <label className="field">{tb("message")}
                    <textarea name="message" rows={2} maxLength={2000} />
                  </label>
                  {turnstileSiteKey && (
                    <div className="cf-turnstile" data-sitekey={turnstileSiteKey} />
                  )}
                  {errorKey && (
                    <p role="alert" className="text-sm font-semibold text-accent">{tb(errorKey as "failed")}</p>
                  )}
                  <button type="submit" className="primary mt-1 w-full" disabled={submitting}>
                    {submitting ? tb("submitting") : tb("submit")}
                  </button>
                </fieldset>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
