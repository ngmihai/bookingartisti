"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { saveHoursAction } from "@/app/account-actions";
import type { loadArtistSchedule } from "@/server/booking/schedules";
import { DatePicker } from "./ui/date-picker";

const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const kinds = { available: "open", blocked: "block", custom_intervals: "custom", restore: "undo" } as const;

export function ScheduleEditor({
  id,
  schedule,
}: {
  id: string;
  schedule: NonNullable<Awaited<ReturnType<typeof loadArtistSchedule>>>;
}) {
  const t = useTranslations("Portal");
  const c = useTranslations("Catalogue");
  const s = useTranslations("Search");
  const [pending, start] = useTransition();
  const [ok, setOk] = useState<boolean>();
  const [kind, setKind] = useState<keyof typeof kinds>("blocked");
  const [exceptionDate, setExceptionDate] = useState("");
  const [count, setCount] = useState(1);
  const [rows, setRows] = useState(() =>
    days.flatMap((_, i) => {
      const rules = schedule.rules.filter(
        (r) => r.weekday === i + 1 && r.isAvailable && !r.validFrom && !r.validTo,
      );
      return (rules.length ? rules : [null]).map((rule) => ({
        day: i + 1,
        enabled: Boolean(rule),
        start: rule?.windowStart?.slice(0, 5) ?? "18:00",
        end: rule?.windowEnd?.slice(0, 5) ?? "23:00",
      }));
    }),
  );

  function save(raw: unknown) {
    start(async () => setOk(await saveHoursAction(id, raw)));
  }

  function hours(i: number, from = "18:00", to = "23:00") {
    return (
      <div key={i} className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
        <label className="field min-w-[6.75rem]">
          {c("start")}
          <input type="time" required name={"start" + i} defaultValue={from} />
        </label>
        <label className="field min-w-[6.75rem]">
          {c("end")}
          <input type="time" required name={"end" + i} defaultValue={to} />
        </label>
      </div>
    );
  }

  function read(data: FormData, i: number) {
    return { start: data.get("start" + i), end: data.get("end" + i) };
  }

  return (
    <details className="panel mt-6">
      <summary className="cursor-pointer font-bold">{t("schedule")}</summary>
      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <form
          className="grid content-start gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            save({
              revision: schedule.revision,
              rules: rows.flatMap((r, i) => (d.has("on" + i) ? [{ weekday: r.day, hours: read(d, i) }] : [])),
            });
          }}
        >
          <h2>{t("weekly")}</h2>
          <p className="text-sm text-muted">{t("hoursHint")}</p>
          <div className="grid gap-2.5">
            {rows.map((r, i) => (
              <div
                key={i}
                className="grid gap-3 rounded-xl border border-rule bg-paper/60 p-3 sm:flex sm:flex-wrap sm:items-end sm:justify-between"
              >
                <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-start sm:gap-1">
                  <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" name={"on" + i} defaultChecked={r.enabled} className="size-4 accent-ink" />
                    {c(days[r.day - 1])}
                  </label>
                  <button
                    type="button"
                    className="text-link text-xs"
                    onClick={() => setRows([...rows, { ...r, enabled: true }])}
                  >
                    {t("addHours")}
                  </button>
                </div>
                {hours(i, r.start, r.end)}
              </div>
            ))}
          </div>
          <button className="secondary mt-1" disabled={pending}>
            {t("saveHours")}
          </button>
        </form>

        <form
          className="grid content-start gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!exceptionDate) return;
            const d = new FormData(e.currentTarget);
            const minutes = (name: string) => (d.get(name) ? Number(d.get(name)) : null);
            save({
              revision: schedule.revision,
              date: exceptionDate,
              kind,
              dayCutoff: d.get("cutoff") || null,
              bufferBeforeMin: minutes("before"),
              bufferAfterMin: minutes("after"),
              travelBufferMin: minutes("travel"),
              windows:
                kind === "custom_intervals"
                  ? Array.from({ length: count }, (_, i) => read(d, i))
                  : [],
            });
          }}
        >
          <h2>{t("exception")}</h2>
          {schedule.overrides.length > 0 && (
            <ul className="grid gap-1.5 text-sm">
              {schedule.overrides.map((o) => (
                <li
                  key={o.date}
                  className="flex items-center justify-between rounded-lg border border-rule bg-paper/60 px-3 py-2"
                >
                  <span className="font-semibold tabular-nums">{o.date}</span>
                  <span className="text-muted">{t(kinds[o.kind])}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="field">
            <span>{t("day")}</span>
            <DatePicker
              variant="field"
              name="date"
              required
              label={t("day")}
              value={exceptionDate}
              placeholder={s("pickDate")}
              clearLabel={s("clearDate")}
              nextSaturdayLabel={s("nextSaturday")}
              onChange={setExceptionDate}
            />
          </div>
          <label className="field">
            {t("schedule")}
            <select value={kind} onChange={(e) => setKind(e.target.value as keyof typeof kinds)}>
              {Object.entries(kinds).map(([k, v]) => (
                <option key={k} value={k}>
                  {t(v)}
                </option>
              ))}
            </select>
          </label>
          {kind === "custom_intervals" && (
            <div className="grid gap-2.5">
              {Array.from({ length: count }, (_, i) => hours(i))}
              <button
                type="button"
                className="text-link w-fit text-sm"
                disabled={count >= 12}
                onClick={() => setCount(count + 1)}
              >
                {t("addHours")}
              </button>
            </div>
          )}
          {kind !== "restore" && (
            <>
              <label className="field">
                {t("cutoff")}
                <input type="time" name="cutoff" max="11:59" />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                {(["before", "after", "travel"] as const).map((k) => (
                  <label key={k} className="field">
                    {t(k)}
                    <input type="number" min={0} max={1440} name={k} />
                  </label>
                ))}
              </div>
            </>
          )}
          <button className="secondary mt-1" disabled={pending || !exceptionDate}>
            {t("saveHours")}
          </button>
        </form>
      </div>
      {ok !== undefined && (
        <p role="status" className="notice mt-4">
          {t(ok ? "saved" : "blockedEdit")}
        </p>
      )}
    </details>
  );
}
