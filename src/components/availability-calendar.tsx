"use client";

import { Temporal } from "@js-temporal/polyfill";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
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

const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const statuses = ["available", "partial", "pending", "unavailable"] as const;

export function AvailabilityCalendar({
  slug, month, today, days, stepMinutes, minMinutes, previousMonth, nextMonth,
}: {
  slug: string;
  month: string;
  today: string;
  days: PublicDay[];
  stepMinutes: number;
  minMinutes: number;
  previousMonth: string | null;
  nextMonth: string | null;
}) {
  const t = useTranslations("Catalogue");
  const locale = useLocale();
  const [active, setActive] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { start: number; end: number }>>({});
  const [selected, setSelected] = useState<Record<string, SelectedInterval>>({});
  const step = stepMinutes * 60_000;
  const minimum = minMinutes * 60_000;
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: "Europe/Bucharest", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const monthName = new Intl.DateTimeFormat(locale, { timeZone: "Europe/Bucharest", month: "long", year: "numeric" });
  const dayName = new Intl.DateTimeFormat(locale, { timeZone: "Europe/Bucharest", day: "numeric", month: "long" });
  const atNoon = (date: string) => Temporal.PlainDate.from(date).toPlainDateTime("12:00")
    .toZonedDateTime("Europe/Bucharest").epochMilliseconds;
  const heading = monthName.format(atNoon(`${month}-01`));
  const offset = Temporal.PlainDate.from(days[0].date).dayOfWeek - 1;
  const open = days.find((day) => day.date === active);
  const selectedEntries = Object.entries(selected).sort(([, a], [, b]) => a.start - b.start);

  function formatClock(instant: number, eventDate: string) {
    const label = time.format(instant);
    return isNextLocalDay(instant, eventDate) ? t("nextDayTime", { time: label }) : label;
  }

  function draftFor(date: string, range: Interval) {
    const choices = slotChoices(range, step, minimum);
    const key = `${date}:${range.start}`;
    const current = drafts[key];
    const start = choices.find((choice) => choice.start === current?.start) ?? choices[0];
    const ends = start?.ends ?? [];
    const end = current?.end != null && ends.includes(current.end) ? current.end : ends.at(-1);
    return { key, choices, start, ends, end };
  }

  return (
    <section className="calendar" aria-label={t("calendar")}>
      <div className="mb-2 flex items-center justify-between gap-4">
        <h2 className="capitalize">{heading}</h2>
        <div className="flex gap-2">
          {previousMonth ? (
            <Link scroll={false} className="month-link"
              href={{ pathname: "/artists/[slug]", params: { slug }, query: { month: previousMonth } }}>
              {t("previous")}
            </Link>
          ) : <span />}
          {nextMonth ? (
            <Link scroll={false} className="month-link"
              href={{ pathname: "/artists/[slug]", params: { slug }, query: { month: nextMonth } }}>
              {t("next")}
            </Link>
          ) : <span />}
        </div>
      </div>
      <p className="mb-5 text-sm text-muted">{t("timezone")}</p>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-muted sm:text-sm">
        {weekdays.map((day) => <div key={day} title={t(day)} className="truncate py-2">{t(day).slice(0, 2)}</div>)}
        {Array.from({ length: offset }, (_, index) => <div key={`empty-${index}`} />)}
        {days.map((day) => {
          const number = Temporal.PlainDate.from(day.date).day;
          const hasSelection = selectedEntries.some(([, item]) => item.eventDate === day.date);
          return (
            <button key={day.date} type="button" data-status={day.status}
              data-today={day.date === today || undefined}
              data-selected={hasSelection || undefined}
              disabled={day.status === "unavailable"}
              aria-pressed={active === day.date} aria-label={`${number} ${t(day.status)}`}
              className="day" onClick={() => setActive(day.date)}>
              {number}
            </button>
          );
        })}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted" aria-label={t("legend")}>
        {statuses.map((status) => (
          <li key={status} className="flex items-center gap-2">
            <span className="status-swatch" data-status={status} aria-hidden="true" />
            <span>{t(status)}</span>
          </li>
        ))}
      </ul>
      {open && (
        <div className="panel mt-6 grid gap-4">
          <h3>{dayName.format(atNoon(open.date))}</h3>
          <p>{t(open.status)}</p>
          {open.status === "pending" && <p className="text-sm text-muted">{t("pendingHint")}</p>}
          {open.cities.length > 0 && (
            <p>{t("gigCities", { cities: new Intl.ListFormat(locale, { type: "conjunction" }).format(open.cities) })}</p>
          )}
          {open.free.map((range) => {
            const draft = draftFor(open.date, range);
            if (!draft.start || draft.end == null) return null;
            const start = draft.start;
            const end = draft.end;
            return (
              <div key={range.start} className="grid gap-2 border-t border-rule pt-3">
                <p className="text-xs font-semibold text-muted">
                  {t("freeWindow", { range: `${formatClock(range.start, open.date)}–${formatClock(range.end, open.date)}` })}
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="field">{t("start")}
                    <select value={start.start} onChange={(event) => {
                      const nextStart = Number(event.target.value);
                      const next = draft.choices.find((choice) => choice.start === nextStart);
                      setDrafts((current) => ({ ...current, [draft.key]: { start: nextStart, end: next?.ends.at(-1) ?? nextStart } }));
                    }}>
                      {draft.choices.map((choice) => (
                        <option key={choice.start} value={choice.start}>{formatClock(choice.start, open.date)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">{t("end")}
                    <select value={end} onChange={(event) => {
                      setDrafts((current) => ({
                        ...current, [draft.key]: { start: start.start, end: Number(event.target.value) },
                      }));
                    }}>
                      {draft.ends.map((option) => (
                        <option key={option} value={option}>{formatClock(option, open.date)}</option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="month-link" onClick={() => {
                    setSelected((current) => ({
                      ...current,
                      [draft.key]: { eventDate: open.date, start: start.start, end },
                    }));
                  }}>{t("add")}</button>
                </div>
              </div>
            );
          })}
          {open.free.length > 0 && <p className="text-sm text-muted">{t("requestNote")}</p>}
        </div>
      )}
      <div className="mt-6" role="status" aria-label={t("selection")}>
        <h3>{t("selection")}</h3>
        {selectedEntries.length === 0 ? <p className="mt-2 text-muted">{t("none")}</p> : (
          <ul className="mt-3 grid gap-2">
            {selectedEntries.map(([key, interval]) => {
              const label = dayName.format(atNoon(interval.eventDate));
              const rangeLabel = `${formatClock(interval.start, interval.eventDate)}–${formatClock(interval.end, interval.eventDate)}`;
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-3">
                  <span>{label} {rangeLabel}</span>
                  <button type="button" className="text-link" onClick={() => {
                    setSelected((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== key)));
                  }}>{t("remove", { date: label, range: rangeLabel })}</button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
