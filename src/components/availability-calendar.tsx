"use client";
import { areaName, type Area } from "@/regions";

import { Temporal } from "@js-temporal/polyfill";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { joinWaitlistAction, submitInquiryAction } from "@/app/booking-actions";
import { noPasswordManager } from "@/form-attrs";
import { Link, useRouter } from "@/i18n/navigation";
import {localInstant} from "@/server/booking/event-day";
import { isNextLocalDay, slotChoices } from "@/server/booking/choices";
import type { DateStatus, Interval } from "@/server/booking/intervals";
import { PhoneInput } from "./phone-input";
import { saveRecentShare } from "./recent-shares";
import { TurnstileWidget } from "./turnstile-widget";

export type PublicDay = {
  date: string;
  status: DateStatus;
  free: Interval[];
  cities: string[];
  openWindows?: Interval[];
  hasConfirmedBlock?: boolean;
  queueCount?: number;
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
  slug, artistName, month, today, leadingDays = [], days, trailingDays = [], stepMinutes, minMinutes, previousMonth, nextMonth,
  initialDate, initialCity, initialEvent, area, inquiryHours, eventTypes, waitlistEnabled = true, turnstileSiteKey,
}: {
  area?: Area; initialDate?:string;initialCity?:string;initialEvent?:string;inquiryHours:number;
  slug: string;
  artistName: string;
  month: string;
  today: string;
  leadingDays?: PublicDay[];
  days: PublicDay[];
  trailingDays?: PublicDay[];
  stepMinutes: number;
  minMinutes: number;
  previousMonth: string | null;
  nextMonth: string | null;
  eventTypes: readonly EventTypeOption[];
  waitlistEnabled?: boolean;
  turnstileSiteKey?: string;
}) {
  const t = useTranslations("Catalogue");
  const locale = useLocale() as "ro" | "en";
  const tb = useTranslations("Booking");
  const search = useTranslations("Search");
  const cityLabel = area?.county || area?.country
    ? search("location", { area: areaName(area, locale) })
    : tb("city");
  const tw = useTranslations("Waitlist");
  const router = useRouter();
  const [stepIndex, setStepIndex] = useState<1 | 2 | 3>(1);
  const [active, setActive] = useState<string | null>(initialDate??null);
  const [resetKey,resetWidget]=useState(0);
  const [waitWindow,chooseWaitWindow]=useState(0);
  const sheet=useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState<Record<string, { start: number; end: number }>>({});
  const [selected, setSelected] = useState<Record<string, SelectedInterval>>({});
  const [formValues, setFormValues] = useState({
    clientName: "",
    clientEmail: "",
    clientPhone: "",
    eventTypeId: eventTypes.find(e=>e.key===initialEvent)?.id??eventTypes[0]?.id ?? "",
    locationCity: initialCity??"",
    locationVenue: "",
    message: "",
  });
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [conflicting,setConflicting]=useState<SelectedInterval[]>([]);
  const [waitlistFallbackSlot, setWaitlistFallbackSlot] = useState<SelectedInterval | null>(null);
  const [waitlistJoined, setWaitlistJoined] = useState<{ date: string; aheadCount: number } | null>(null);
  const [waitlistErrorKey, setWaitlistErrorKey] = useState<string | null>(null);
  const [monthNotice, setMonthNotice] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [activeWindowByDate, setActiveWindowByDate] = useState<Record<string, number>>({});
  const [submitting, startSubmit] = useTransition();
  const [joiningWaitlist, startJoinWaitlist] = useTransition();
  const sectionRef = useRef<HTMLElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const step = stepMinutes * 60_000;
  const minimum = minMinutes * 60_000;
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false });
  const monthName = new Intl.DateTimeFormat(locale, { timeZone: zone, month: "long", year: "numeric" });
  const longDay = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long" });
  const shortDay = new Intl.DateTimeFormat(locale, { timeZone: zone, day: "numeric", month: "short" });
  const atNoon = (date: string) => Temporal.PlainDate.from(date).toPlainDateTime("12:00")
    .toZonedDateTime(zone).epochMilliseconds;
  const heading = monthName.format(atNoon(`${month}-01`));
  const open = [...leadingDays, ...days, ...trailingDays].find((day) => day.date === active);
  const selectedEntries = Object.entries(selected).sort(([, a], [, b]) => a.start - b.start);
  const effectiveStep: 1 | 2 | 3 = stepIndex > 1 && selectedEntries.length === 0 && !waitlistFallbackSlot ? 1 : stepIndex;
  const sheetVisible = sheetOpen && effectiveStep === 1 && selectedEntries.length > 0;
  useEffect(()=>{
    if(initialDate)details.current?.scrollIntoView({block:"start"});
  },[initialDate]);
  useEffect(()=>{
    const dialog=sheet.current;
    if(!sheetVisible||!dialog)return;
    dialog.showModal();
    const media=window.matchMedia("(min-width:1024px)");
    const close=()=>{if(media.matches)setSheetOpen(false)};
    media.addEventListener("change",close);
    return ()=>{media.removeEventListener("change",close);dialog.close()};
  },[sheetVisible]);
  const selectedEventType = eventTypes.find((type) => type.id === formValues.eventTypeId) ?? eventTypes[0];

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  function goToStep(next: 1 | 2 | 3) {
    setSheetOpen(false);
    setStepIndex(next);
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      sectionRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
  }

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

  function draftFor(date: string, window: Interval, prefix = "", defaultFull = false) {
    const choices = slotChoices(window, step, minimum);
    const key = `${prefix}${date}:${window.start}`;
    const current = drafts[key] ?? selected[key];
    const start = choices.find((choice) => choice.start === current?.start) ?? choices[0];
    const ends = start?.ends ?? [];
    const preferredMs = Math.max(minimum, 2 * 60 * 60_000);
    const fallbackEnd = defaultFull
      ? ends.at(-1)
      : (ends.find((option) => option - start.start === preferredMs) ?? ends.at(-1));
    const end = current?.end != null && ends.includes(current.end) ? current.end : fallbackEnd;
    return { key, choices, start, ends, end };
  }

  function choose(date: string) {
    chooseWaitWindow(0);
    setActive(date);
    setWaitlistErrorKey(null);
    setWaitlistJoined((prev) => (prev?.date === date ? prev : null));
    requestAnimationFrame(() => {
      if (!window.matchMedia("(max-width: 1023px)").matches) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      details.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    });
  }

  function chooseOutsideDay(day: PublicDay) {
    const targetMonth = day.date.slice(0, 7);
    choose(day.date);
    setMonthNotice(t("switchedMonth", { month: monthName.format(atNoon(`${targetMonth}-01`)) }));
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setMonthNotice(null), 3500);
    router.push(monthLink(targetMonth), { scroll: false });
  }

  function handleInquirySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorKey(null);
    setWaitlistFallbackSlot(null);
    const form = new FormData(event.currentTarget);
    const slots = selectedEntries.map(([, slot]) => slot);
    const payload = {
      artistSlug: slug,
      slots,
      clientName: formValues.clientName,
      clientEmail: formValues.clientEmail,
      clientPhone: formValues.clientPhone,
      eventTypeId: formValues.eventTypeId || (eventTypes[0]?.id ?? ""),
      locationCity: formValues.locationCity,
      locationVenue: formValues.locationVenue,
      message: formValues.message,
      locale,
      turnstileToken: String(form.get("cf-turnstile-response") ?? "") || undefined,
      website: String(form.get("website") ?? "") || undefined,
    };

    startSubmit(async () => {
      const result = await submitInquiryAction(payload);
      if (result.ok) {
        saveRecentShare({
          reference: result.reference,
          shareToken: result.shareToken,
          artistName,
          createdAt: new Date().toISOString(),
        });
        router.push({ pathname: "/booking/[token]", params: { token: result.shareToken } });
        return;
      }
      resetWidget(k=>k+1);
      if (result.code === "slot_taken") {
        const dates=[...new Set(slots.map(s=>s.eventDate))];
        const fresh=await Promise.all(dates.map(async date=>{
          const query=new URLSearchParams({date,city:formValues.locationCity});
          try{
            const res=await fetch(`/api/v1/artists/${encodeURIComponent(slug)}/availability?${query}`,{cache:"no-store"});
            if(res.ok)return await res.json() as {date:string;free:Interval[]};
          }catch{/* Keep the original choices on network failure. */}
          return null;
        }));
        const conflicts=slots.filter(slot=>{
          const day=fresh.find(d=>d?.date===slot.eventDate);
          return day && !day.free.some(w=>w.start<=slot.start&&slot.end<=w.end);
        });
        if(waitlistEnabled&&conflicts.length){setConflicting(conflicts);setWaitlistFallbackSlot(conflicts[0]);}
        router.refresh();
      }
      const map: Record<string, string> = {
        slot_taken: "slotTaken",
        too_many_holds: "tooManyHolds",
        rate_limited: "rateLimited",
        bot_check_failed: "botCheckFailed",
        invalid_input: "invalidInput",
        invalid_slot: "invalidInput",
        invalid_event_type: "invalidInput",
      };
      setErrorKey(map[result.code] ?? "failed");
    });
  }

  function handleWaitlistSubmit(slot: SelectedInterval, event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWaitlistErrorKey(null);
    const form = new FormData(event.currentTarget);
    const payload = {
      artistSlug: slug,
      slot,
      locationCity:String(form.get("locationCity")||formValues.locationCity)||undefined,
      clientName: String(form.get("clientName") ?? ""),
      clientEmail: String(form.get("clientEmail") ?? ""),
      clientPhone: String(form.get("clientPhone") ?? ""),
      locale,
      turnstileToken: String(form.get("cf-turnstile-response") ?? "") || undefined,
      website: String(form.get("website") ?? "") || undefined,
    };

    startJoinWaitlist(async () => {
      const result = await joinWaitlistAction(payload);
      if (result.ok) {
        setWaitlistJoined({ date: slot.eventDate, aheadCount: result.aheadCount });
        setWaitlistFallbackSlot(null);
        return;
      }
      const map: Record<string, string> = {
        already_booked: "alreadyBooked",
        duplicate_contact: "duplicateContact",
        already_waiting: "alreadyOnList",
        waitlist_disabled: "waitlistDisabled",
        too_many_entries: "tooManyEntries",
        invalid_slot: "invalidRange",
        slot_free: "slotFreeNow",
        rate_limited: "rateLimited",
        bot_check_failed: "botCheckFailed",
      };
      resetWidget(k=>k+1);
      setWaitlistErrorKey(map[result.code] ?? "failed");
    });
  }

  const monthLink = (target: string) => ({ pathname: "/artists/[slug]", params: { slug }, query: { month: target,...area,...(initialCity?{city:initialCity}:{}),...(initialEvent?{eventType:initialEvent}:{}) } }) as const;
  const openWaitlistWindows = open?.openWindows ?? [];
  const showWaitlistPanel = Boolean(
    open
    && open.free.length === 0
    && waitlistEnabled
    && openWaitlistWindows.length > 0
    && (open.status === "pending" || (open.status === "unavailable" && open.hasConfirmedBlock)),
  );
  const waitlistFirstWindow = open && showWaitlistPanel ? openWaitlistWindows[waitWindow]??openWaitlistWindows[0] : null;
  const waitlistDraft = open && waitlistFirstWindow ? draftFor(open.date, waitlistFirstWindow, "wl:", true) : null;

  const freeDrafts = open
    ? open.free
      .map((window) => ({ window, draft: draftFor(open.date, window) }))
      .filter((entry): entry is { window: Interval; draft: ReturnType<typeof draftFor> & { start: NonNullable<ReturnType<typeof draftFor>["start"]>; end: number } } =>
        Boolean(entry.draft.start && entry.draft.end != null),
      )
    : [];
  const activeWindowIndex = open && freeDrafts.length > 0
    ? Math.min(activeWindowByDate[open.date] ?? 0, freeDrafts.length - 1)
    : 0;
  const activeFreeDraft = freeDrafts[activeWindowIndex];
  const activeSaved = activeFreeDraft ? selected[activeFreeDraft.draft.key] : undefined;
  const isActiveSavedUnchanged = Boolean(
    activeFreeDraft
    && activeSaved?.start === activeFreeDraft.draft.start.start
    && activeSaved?.end === activeFreeDraft.draft.end,
  );

  function saveActiveSlot(advance: boolean) {
    if (!open || !activeFreeDraft) return;
    setErrorKey(null);
    setWaitlistFallbackSlot(null);
    setSelected((current) => ({
      ...current,
      [activeFreeDraft.draft.key]: {
        eventDate: open.date,
        start: activeFreeDraft.draft.start.start,
        end: activeFreeDraft.draft.end,
      },
    }));
    if (advance) goToStep(2);
  }
  const timelineBasis = open ? (open.openWindows?.length ? open.openWindows : open.free) : [];
  const timelineSpan = open && freeDrafts.length > 0
    ? {
      start: Math.min(...timelineBasis.map((w) => w.start), ...open.free.map((w) => w.start)),
      end: Math.max(...timelineBasis.map((w) => w.end), ...open.free.map((w) => w.end)),
    }
    : null;

  const wizardSteps = [
    { num: 1 as const, label: t("step1") },
    { num: 2 as const, label: t("step2") },
    { num: 3 as const, label: t("step3") },
  ];

  function removeSelectedInterval(key: string) {
    setSelected((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([id]) => id !== key));
      if (Object.keys(next).length === 0) setSheetOpen(false);
      return next;
    });
  }

  function renderSelectedItem(key: string, interval: SelectedInterval) {
    const label = longDay.format(atNoon(interval.eventDate));
    const hours = range(interval.start, interval.end, interval.eventDate);
    return (
      <li key={key} className="flex max-w-full items-center justify-between gap-2.5 rounded-xl border border-rule bg-paper/70 px-3 py-2 text-sm">
        <div className="min-w-0">
          <p className="font-semibold first-letter:uppercase">{label}</p>
          <p className="text-xs text-muted">
            {t("selectedSummary", { range: hours, duration: duration(interval.end - interval.start) })}
          </p>
        </div>
        <button
          type="button"
          className="icon-button size-8 shrink-0"
          aria-label={t("remove", { date: label, range: hours })}
          title={t("remove", { date: label, range: hours })}
          onClick={() => removeSelectedInterval(key)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </li>
    );
  }

  function renderDay(day: PublicDay, outside: boolean) {
    const number = Temporal.PlainDate.from(day.date).day;
    const targetMonth = day.date.slice(0, 7);
    const hasSelection = selectedEntries.some(([, item]) => item.eventDate === day.date);
    const canJoinWaitlistOnUnavailable = Boolean(
      waitlistEnabled
      && day.status === "unavailable"
      && day.hasConfirmedBlock
      && (day.openWindows?.length ?? 0) > 0,
    );
    const monthReachable = !outside || targetMonth === previousMonth || targetMonth === nextMonth;
    const interactive = monthReachable && (day.status !== "unavailable" || canJoinWaitlistOnUnavailable);
    const label = outside ? `${longDay.format(atNoon(day.date))} ${t(day.status)}` : `${number} ${t(day.status)}`;
    return (
      <button key={day.date} type="button" className="day" data-status={day.status}
        data-outside={outside || undefined}
        data-active={active === day.date || undefined}
        data-today={day.date === today || undefined}
        data-selected={hasSelection || undefined}
        aria-current={day.date === today ? "date" : undefined}
        disabled={!interactive}
        aria-pressed={active === day.date} aria-label={label}
        onClick={() => (outside ? chooseOutsideDay(day) : choose(day.date))}>
        <span className="day-number">{number}</span>
        <span className="day-dot" aria-hidden="true" />
      </button>
    );
  }

  const howItWorksCard = (
    <div className="panel hidden gap-3 text-sm lg:grid">
      <h4 className="font-bold tracking-tight">{tb("howItWorksTitle")}</h4>
      <ol className="grid gap-2.5 text-muted">
        {[tb("howItWorks1",{hours:inquiryHours}), tb("howItWorks2"), tb("howItWorks3")].map((text, index) => (
          <li key={text} className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-control text-xs font-bold text-ink">
              {index + 1}
            </span>
            <span>{text}</span>
          </li>
        ))}
      </ol>
    </div>
  );

  return (
    <section
      ref={sectionRef}
      aria-labelledby="availability-title"
      className={effectiveStep === 1 && selectedEntries.length > 0 ? "scroll-mt-6 pb-24 lg:pb-0" : "scroll-mt-6"}
    >
      <h2 id="availability-title" className="text-2xl font-bold tracking-tight sm:text-3xl">{t("sectionTitle")}</h2>
      <p className="mt-2 max-w-xl text-muted">{t("sectionHint")}</p>

      <nav aria-label={t("stepsLabel")} className="mt-6">
        <ol className="wizard-steps">
          {wizardSteps.map((item) => {
            const state = effectiveStep === item.num ? "active" : effectiveStep > item.num ? "done" : "upcoming";
            const clickable = state === "done";
            const badgeContent = state === "done" ? "✓" : item.num;
            return (
              <li key={item.num} className="min-w-0">
                {clickable ? (
                  <button
                    type="button"
                    className="wizard-step w-full cursor-pointer"
                    data-state={state}
                    onClick={() => goToStep(item.num)}
                  >
                    <span className="wizard-badge" aria-hidden="true">{badgeContent}</span>
                    <span>{item.label}</span>
                  </button>
                ) : (
                  <div
                    className="wizard-step"
                    data-state={state}
                    aria-current={state === "active" ? "step" : undefined}
                  >
                    <span className="wizard-badge" aria-hidden="true">{badgeContent}</span>
                    <span>{item.label}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {effectiveStep === 1 && (
        <>
          {selectedEntries.length > 0 && (
            <div className="panel mt-5 hidden border-accent/60 shadow-sm lg:block">
              <div role="status" aria-label={t("selection")}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="status-dot size-2 rounded-full bg-accent" aria-hidden="true" />
                    <h3 className="text-lg font-bold tracking-tight">{t("selection")}</h3>
                    <span className="count-badge">{t("selectionCount", { count: selectedEntries.length })}</span>
                  </div>
                  <button type="button" className="primary w-full sm:w-auto" onClick={() => goToStep(2)}>
                    {t("continueToDetails")} <span aria-hidden="true">→</span>
                  </button>
                </div>
                <ul className="mt-3 flex flex-wrap gap-2 border-t border-rule pt-3">
                  {selectedEntries.map(([key, interval]) => renderSelectedItem(key, interval))}
                </ul>
              </div>
            </div>
          )}

          <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] lg:gap-8">
            <div role="group" aria-label={t("calendar")} className="panel">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <h3 className="text-lg font-bold tracking-tight capitalize sm:text-xl">{heading}</h3>
                  {monthNotice && (
                    <span
                      aria-live="polite"
                      className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-paper px-2.5 py-0.5 text-xs font-semibold text-ink"
                    >
                      <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                      {monthNotice}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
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

              <div className="mt-5 grid grid-cols-7 gap-1 text-center text-xs font-semibold tracking-wide text-muted uppercase sm:gap-1.5">
                {weekdays.map((day) => (
                  <abbr key={day} title={t(day)} className="py-1 no-underline">{t(`weekdaysShort.${day}`)}</abbr>
                ))}
              </div>
              <div className="mt-1.5 grid grid-cols-7 gap-1 sm:gap-1.5">
                {leadingDays.map((day) => renderDay(day, true))}
                {days.map((day) => renderDay(day, false))}
                {trailingDays.map((day) => renderDay(day, true))}
              </div>

              <div className="mt-5 border-t border-rule pt-4">
                <ul className="flex flex-wrap gap-x-5 gap-y-2.5 text-sm" aria-label={t("legend")}>
                  {statuses.map((status) => (
                    <li key={status} className="flex items-center gap-2">
                      <span className="legend-swatch" data-status={status} aria-hidden="true" />
                      {t(status)}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted">{t("timezone")}</p>
              </div>
            </div>

            <div className="grid gap-5 lg:sticky lg:top-6">
              <div ref={details} className="panel scroll-mt-6">
                {!open ? (
                  <div className="flex flex-col items-center gap-3 py-8 text-center">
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
                    {open.status === "unavailable" && showWaitlistPanel && (
                      <p className="mt-3 text-sm text-muted">{t("unavailableWaitlistHint")}</p>
                    )}
                    {timelineSpan && open.free.length > 0 && (() => {
                      const total = Math.max(1, timelineSpan.end - timelineSpan.start);
                      const leftPct = (value: number) => `${Math.max(0, Math.min(100, ((value - timelineSpan.start) / total) * 100))}%`;
                      const widthPct = (spanMs: number) => `${Math.max(0, Math.min(100, (spanMs / total) * 100))}%`;
                      const isPartial = open.status === "partial";
                      const visibleTimelineItems = freeDrafts
                        .map(({ draft }, index) => {
                          const isSaved = Boolean(selected[draft.key]);
                          if (!isSaved && index !== activeWindowIndex) return null;
                          return { draft, isSaved };
                        })
                        .filter((item): item is { draft: (typeof freeDrafts)[number]["draft"]; isSaved: boolean } => Boolean(item));
                      const hasSavedSlice = visibleTimelineItems.some((item) => item.isSaved);
                      const hasDraftSlice = visibleTimelineItems.some((item) => !item.isSaved);
                      return (
                        <div className="mt-4 rounded-xl border border-rule bg-paper/60 p-3">
                          <div
                            className="timeline-track"
                            data-partial={isPartial || undefined}
                            role="img"
                            aria-label={t("timelineLabel", {
                              start: clock(timelineSpan.start, open.date),
                              end: clock(timelineSpan.end, open.date),
                            })}
                          >
                            {open.free.map((w) => (
                              <span
                                key={`free-${w.start}`}
                                className="timeline-free"
                                style={{ left: leftPct(w.start), width: widthPct(w.end - w.start) }}
                              />
                            ))}
                            {visibleTimelineItems.map(({ draft, isSaved }) => (
                              <span
                                key={`sel-${draft.key}`}
                                className="timeline-selection"
                                data-saved={isSaved || undefined}
                                style={{ left: leftPct(draft.start.start), width: widthPct(draft.end - draft.start.start) }}
                              />
                            ))}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-xs font-medium text-muted tabular-nums">
                            <span>{clock(timelineSpan.start, open.date)}</span>
                            <span>{clock(timelineSpan.end, open.date)}</span>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] font-semibold text-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="size-2.5 rounded-sm border border-[var(--available-line)] bg-[var(--available-bg)]" aria-hidden="true" />
                              {t("timelineFree")}
                            </span>
                            {isPartial && (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="timeline-busy-swatch size-2.5 rounded-sm border border-rule" aria-hidden="true" />
                                {t("timelineBusy")}
                              </span>
                            )}
                            {hasDraftSlice && (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="size-2.5 rounded-full bg-ink" aria-hidden="true" />
                                {t("timelineSelected")}
                              </span>
                            )}
                            {hasSavedSlice && (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="size-2.5 rounded-full bg-accent" aria-hidden="true" />
                                {t("timelineSaved")}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    {freeDrafts.length > 1 && (
                      <div className="mt-4 border-t border-rule pt-4" role="group" aria-label={t("availableWindows")}>
                        <p className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{t("availableWindows")}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {freeDrafts.map(({ window, draft }, index) => {
                            const isTabActive = index === activeWindowIndex;
                            const isSaved = Boolean(selected[draft.key]);
                            return (
                              <button
                                key={window.start}
                                type="button"
                                className="duration-chip gap-1.5"
                                aria-pressed={isTabActive}
                                onClick={() => setActiveWindowByDate((prev) => ({ ...prev, [open.date]: index }))}
                              >
                                {isSaved && <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />}
                                <span>{range(window.start, window.end, open.date)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {activeFreeDraft && (
                      <div key={activeFreeDraft.window.start} className="slot-picker mt-4 border-t border-rule pt-4">
                        {(() => {
                          const { window, draft } = activeFreeDraft;
                          const start = draft.start.start;
                          const end = draft.end;
                          const windowMinutes = Math.round((window.end - window.start) / 60_000);
                          const presetMinutes = Array.from(new Set([minMinutes, 60, 120, 180, 240]))
                            .filter((m) => m >= minMinutes && m < windowMinutes && m % stepMinutes === 0)
                            .slice(0, 4);
                          const date=Temporal.PlainDate.from(open.date);
                          const evening={start:localInstant(date,"18:00"),end:localInstant(date,"23:00")};
                          const canEvening=draft.choices.some(c=>c.start===evening.start&&c.ends.includes(evening.end));
                          const showFullWindowChip = windowMinutes > minMinutes && draft.choices[0].ends.includes(window.end);
                          const isFullWindow = start === draft.choices[0].start && end === window.end;
                          return (
                            <>
                              <div className="flex items-baseline justify-between gap-2">
                                <p className="text-sm font-semibold">{t("freeWindow", { range: range(window.start, window.end, open.date) })}</p>
                                <span className="text-xs font-semibold text-muted">{t("duration", { duration: duration(end - start) })}</span>
                              </div>
                              {(presetMinutes.length > 0 || showFullWindowChip) && (
                                <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={t("quickDurations")}>
                                  {canEvening&&<button type="button" className="duration-chip" aria-pressed={start===evening.start&&end===evening.end}
                                    onClick={()=>setDrafts(current=>({...current,[draft.key]:evening}))}>{t("evening")}</button>}
                                  {presetMinutes.map((mins) => {
                                    const presetMs = mins * 60_000;
                                    const activeChip = end - start === presetMs && !(isFullWindow && !showFullWindowChip);
                                    return (
                                      <button
                                        key={mins}
                                        type="button"
                                        className="duration-chip"
                                        aria-pressed={activeChip}
                                        onClick={() => {
                                          const candidateEnd = start + presetMs;
                                          if (candidateEnd <= window.end && draft.ends.includes(candidateEnd)) {
                                            setDrafts((current) => ({ ...current, [draft.key]: { start, end: candidateEnd } }));
                                            return;
                                          }
                                          const shifted = [...draft.choices]
                                            .reverse()
                                            .find((choice) => choice.start + presetMs <= window.end && choice.ends.includes(choice.start + presetMs));
                                          if (shifted) {
                                            setDrafts((current) => ({ ...current, [draft.key]: { start: shifted.start, end: shifted.start + presetMs } }));
                                          }
                                        }}
                                      >
                                        {duration(presetMs)}
                                      </button>
                                    );
                                  })}
                                  {showFullWindowChip && (
                                    <button
                                      type="button"
                                      className="duration-chip"
                                      aria-pressed={isFullWindow}
                                      onClick={() => {
                                        setDrafts((current) => ({
                                          ...current,
                                          [draft.key]: { start: draft.choices[0].start, end: window.end },
                                        }));
                                      }}
                                    >
                                      {t("fullWindow")}
                                    </button>
                                  )}
                                </div>
                              )}
                              <div className="mt-3 grid grid-cols-2 gap-3">
                                <label className="field">{t("start")}
                                  <select value={start} onChange={(event) => {
                                    const nextStart = Number(event.target.value);
                                    const next = draft.choices.find((choice) => choice.start === nextStart);
                                    const currentDuration = end - start;
                                    const preservedEnd = nextStart + currentDuration;
                                    const nextEnd = next?.ends.includes(preservedEnd) ? preservedEnd : (next?.ends.at(-1) ?? nextStart);
                                    setDrafts((current) => ({
                                      ...current, [draft.key]: { start: nextStart, end: nextEnd },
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
                              {minMinutes > 60 && (
                                <p className="mt-2 text-xs text-muted">{t("minDurationNote", { duration: duration(minimum) })}</p>
                              )}
                            </>
                          );
                        })()}
                        {selectedEntries.length === 0 && (
                          <button type="button" className="primary mt-4 w-full" onClick={() => saveActiveSlot(true)}>
                            {t("continueWithSlot")} <span aria-hidden="true">→</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={selectedEntries.length === 0 ? "month-link mt-2.5 w-full text-center" : "month-link mt-4 w-full text-center"}
                          disabled={isActiveSavedUnchanged}
                          onClick={() => saveActiveSlot(false)}
                        >
                          {isActiveSavedUnchanged ? t("added") : activeSaved ? t("update") : t("add")}
                        </button>
                      </div>
                    )}
                    {open.free.length > 0 && <p className="mt-4 text-xs text-muted">{t("requestNote")}</p>}

                    {showWaitlistPanel && waitlistDraft && waitlistDraft.start && waitlistDraft.end != null && (
                      <div className="mt-4 grid gap-3.5 border-t border-rule pt-4">
                        <p className="text-xs font-semibold text-muted">
                          {t("queueCount", { count: waitlistJoined?.date === open.date ? waitlistJoined.aheadCount : (open.queueCount ?? 0) })}
                        </p>
                        {waitlistJoined?.date === open.date ? (
                          <div role="status" className="grid gap-1.5 rounded-xl border border-rule bg-paper p-3.5 text-sm">
                            <p className="font-bold">{tw("joinedHeading")}</p>
                            <p className="text-muted">{tw("joinedDetail")}</p>
                          </div>
                        ) : (
                          <form
                            className="slot-picker grid gap-3"
                            onSubmit={(event) => handleWaitlistSubmit(
                              { eventDate: open.date, start: waitlistDraft.start!.start, end: waitlistDraft.end! },
                              event,
                            )}
                          >
                            <div>
                              <h4 className="font-bold tracking-tight">{tw("joinTitle")}</h4>
                              {openWaitlistWindows.length>1&&<label className="field">{t("waitWindows")}
                               <select value={waitWindow} onChange={e=>chooseWaitWindow(Number(e.target.value))}>
                                {openWaitlistWindows.map((w,i)=><option value={i} key={w.start}>{range(w.start,w.end,open.date)}</option>)}
                               </select>
                              </label>}
                              <label className="field">{cityLabel}<input name="locationCity" minLength={2} maxLength={120} defaultValue={formValues.locationCity}/></label>
                              <p className="mt-1 text-xs text-muted">{tw("joinHint")}</p>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <label className="field">{t("start")}
                                <select value={waitlistDraft.start.start} onChange={(event) => {
                                  const nextStart = Number(event.target.value);
                                  const next = waitlistDraft.choices.find((choice) => choice.start === nextStart);
                                  setDrafts((current) => ({
                                    ...current,
                                    [waitlistDraft.key]: { start: nextStart, end: next?.ends.at(-1) ?? nextStart },
                                  }));
                                }}>
                                  {waitlistDraft.choices.map((choice) => (
                                    <option key={choice.start} value={choice.start}>{clock(choice.start, open.date)}</option>
                                  ))}
                                </select>
                              </label>
                              <label className="field">{t("end")}
                                <select value={waitlistDraft.end} onChange={(event) => {
                                  setDrafts((current) => ({
                                    ...current,
                                    [waitlistDraft.key]: { start: waitlistDraft.start!.start, end: Number(event.target.value) },
                                  }));
                                }}>
                                  {waitlistDraft.ends.map((option) => (
                                    <option key={option} value={option}>{clock(option, open.date)}</option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <fieldset disabled={joiningWaitlist} className="grid gap-3">
                              <label className="field">{tb("name")}
                                <input name="clientName" required minLength={2} maxLength={120} autoComplete="name" {...noPasswordManager} />
                              </label>
                              <label className="field">{tb("email")}
                                <input type="email" name="clientEmail" required maxLength={254} autoComplete="email" {...noPasswordManager} />
                              </label>
                              <PhoneInput
                                name="clientPhone"
                                label={tb("phone")}
                                countryCodeLabel={tb("countryCode")}
                                locale={locale}
                                required
                              />
                              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp-field" />
                              {turnstileSiteKey && <TurnstileWidget resetKey={resetKey} siteKey={turnstileSiteKey} />}
                              {waitlistErrorKey && (
                                <div role="alert" className="grid gap-1 text-sm font-semibold text-alert">
                                  <p>
                                    {waitlistErrorKey === "botCheckFailed" || waitlistErrorKey === "failed"
                                      ? tb(waitlistErrorKey as "failed")
                                      : tw(waitlistErrorKey as "alreadyOnList")}
                                  </p>
                                  {waitlistErrorKey === "alreadyBooked" && (
                                    <Link href="/my-bookings" className="text-link w-fit text-xs">
                                      {tw("checkMyBookings")} <span aria-hidden="true">→</span>
                                    </Link>
                                  )}
                                </div>
                              )}
                              <button type="submit" className="primary mt-1 w-full" disabled={joiningWaitlist}>
                                {joiningWaitlist ? tw("joining") : tw("joinButton")}
                              </button>
                            </fieldset>
                          </form>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {selectedEntries.length > 0 && (
            <>
              <div className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface/95 px-4 py-2.5 shadow-lg backdrop-blur lg:hidden">
                <div role="status" aria-label={t("selection")} className="mx-auto flex max-w-lg items-center justify-between gap-2.5">
                  <button
                    type="button"
                    aria-expanded={sheetVisible}
                    onClick={() => setSheetOpen((prev) => !prev)}
                    className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                  >
                    <span className="status-dot size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted uppercase">
                        <span>{t("selectionCount", { count: selectedEntries.length })}</span>
                        <span className="text-ink normal-case">· {t("viewSelection")}</span>
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          className={`size-3.5 text-ink transition-transform ${sheetVisible ? "rotate-180" : ""}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M5 12.5 10 7.5l5 5" />
                        </svg>
                      </span>
                      <span className="block truncate text-[13px] font-bold text-ink tabular-nums">
                        {shortDay.format(atNoon(selectedEntries[0][1].eventDate))} · {clock(selectedEntries[0][1].start, selectedEntries[0][1].eventDate)}–{clock(selectedEntries[0][1].end, selectedEntries[0][1].eventDate)}
                        {selectedEntries.length > 1 ? ` (${t("moreIntervals", { count: selectedEntries.length - 1 })})` : ""}
                      </span>
                    </span>
                  </button>
                  <button type="button" className="primary shrink-0 px-4 py-2.5 text-sm" onClick={() => goToStep(2)}>
                    {t("continueShort")} <span aria-hidden="true">→</span>
                  </button>
                </div>
              </div>

              {sheetVisible && (
                  <dialog ref={sheet} onCancel={()=>setSheetOpen(false)}
                    aria-label={t("selection")}
                    className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none text-ink backdrop:bg-black/50 z-50 max-h-[75svh] overflow-y-auto rounded-t-3xl border-t border-rule bg-surface p-5 shadow-2xl lg:hidden"
                  >
                    <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-rule" aria-hidden="true" />
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="status-dot size-2 rounded-full bg-accent" aria-hidden="true" />
                        <h3 className="text-lg font-bold tracking-tight">{t("selection")}</h3>
                        <span className="count-badge">{t("selectionCount", { count: selectedEntries.length })}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-button size-9 shrink-0"
                        aria-label={t("closeSelection")}
                        onClick={() => setSheetOpen(false)}
                      >
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor"
                          strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </div>
                    <ul className="mt-4 grid gap-2.5 border-t border-rule pt-4">
                      {selectedEntries.map(([key, interval]) => renderSelectedItem(key, interval))}
                    </ul>
                    <button type="button" className="primary mt-5 w-full" onClick={() => goToStep(2)}>
                      {t("continueToDetails")} <span aria-hidden="true">→</span>
                    </button>
                  </dialog>
              )}
            </>
          )}
        </>
      )}

      {effectiveStep === 2 && (
        <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] lg:gap-8">
          <form
            className="panel grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              setErrorKey(null);
              goToStep(3);
            }}
          >
            <div>
              <h3 className="text-xl font-bold tracking-tight">{tb("formTitle")}</h3>
              <p className="mt-1 text-sm text-muted">{tb("formHint")}</p>
            </div>

            <div className="grid gap-3.5">
              <p className="text-xs font-bold tracking-wider text-muted uppercase">{tb("eventSection")}</p>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="field">{tb("eventType")}
                  <select
                    name="eventTypeId"
                    required
                    value={formValues.eventTypeId}
                    onChange={(event) => setFormValues((prev) => ({ ...prev, eventTypeId: event.target.value }))}
                  >
                    {eventTypes.map((type) => (
                      <option key={type.id} value={type.id}>{type.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field">{cityLabel}
                  <input
                    name="locationCity"
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    value={formValues.locationCity}
                    onChange={(event) => setFormValues((prev) => ({ ...prev, locationCity: event.target.value }))}
                  />
                </label>
              </div>
              <label className="field">{tb("venue")}
                <input
                  name="locationVenue"
                  maxLength={200}
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  value={formValues.locationVenue}
                  onChange={(event) => setFormValues((prev) => ({ ...prev, locationVenue: event.target.value }))}
                />
              </label>
            </div>

            <div className="grid gap-3.5 border-t border-rule pt-4">
              <p className="text-xs font-bold tracking-wider text-muted uppercase">{tb("contactSection")}</p>
              <label className="field">{tb("name")}
                <input
                  name="clientName"
                  required
                  minLength={2}
                  maxLength={120}
                  autoComplete="name"
                  {...noPasswordManager}
                  value={formValues.clientName}
                  onChange={(event) => setFormValues((prev) => ({ ...prev, clientName: event.target.value }))}
                />
              </label>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="field">{tb("email")}
                  <input
                    type="email"
                    name="clientEmail"
                    required
                    maxLength={254}
                    autoComplete="email"
                    {...noPasswordManager}
                    value={formValues.clientEmail}
                    onChange={(event) => setFormValues((prev) => ({ ...prev, clientEmail: event.target.value }))}
                  />
                </label>
                <PhoneInput
                  name="clientPhone"
                  label={tb("phone")}
                  countryCodeLabel={tb("countryCode")}
                  locale={locale}
                  value={formValues.clientPhone}
                  onChange={(e164) => setFormValues((prev) => ({ ...prev, clientPhone: e164 }))}
                  required
                />
              </div>
              <label className="field">{tb("message")}
                <textarea
                  name="message"
                  rows={2}
                  maxLength={2000}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  value={formValues.message}
                  onChange={(event) => setFormValues((prev) => ({ ...prev, message: event.target.value }))}
                />
              </label>
            </div>

            <div className="flex flex-col-reverse gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
              <button type="button" className="month-link w-full text-center sm:w-auto" onClick={() => goToStep(1)}>
                <span aria-hidden="true">←</span> {t("back")}
              </button>
              <button type="submit" className="primary w-full sm:w-auto">
                {tb("reviewButton")} <span aria-hidden="true">→</span>
              </button>
            </div>
          </form>

          <aside className="order-first grid gap-5 lg:sticky lg:top-6 lg:order-last">
            <div className="panel border-accent/50">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="status-dot size-2 rounded-full bg-accent" aria-hidden="true" />
                    <h3 className="text-base font-bold tracking-tight">{t("selection")}</h3>
                  </div>
                  <p className="mt-1 text-sm text-muted">{tb("reviewArtist")}: <span className="font-semibold text-ink">{artistName}</span></p>
                </div>
                <button type="button" className="text-link shrink-0 text-sm" onClick={() => goToStep(1)}>
                  {t("edit")}
                </button>
              </div>
              <ul className="mt-3 divide-y divide-rule border-t border-rule">
                {selectedEntries.map(([key, interval]) => {
                  const label = longDay.format(atNoon(interval.eventDate));
                  const hours = range(interval.start, interval.end, interval.eventDate);
                  return (
                    <li key={key} className="py-2.5 text-sm">
                      <p className="font-semibold first-letter:uppercase">{label}</p>
                      <p className="text-muted">
                        {t("selectedSummary", { range: hours, duration: duration(interval.end - interval.start) })}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-muted">{t("timezone")}</p>
            </div>
            {howItWorksCard}
          </aside>
        </div>
      )}

      {effectiveStep === 3 && (
        <div className="mt-6 grid gap-5">
          {selectedEntries.length > 0 && (
            <form
              className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] lg:gap-8"
              onSubmit={handleInquirySubmit}
            >
              <div className="panel grid gap-5">
                <div>
                  <h3 className="text-xl font-bold tracking-tight">{tb("reviewTitle")}</h3>
                  <p className="mt-1 text-sm text-muted">{tb("reviewHint")}</p>
                </div>

                <div className="grid gap-4 rounded-xl border border-rule bg-paper/60 p-4 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-bold tracking-wider text-muted uppercase">{tb("eventSection")}</p>
                    <button type="button" className="text-link shrink-0 text-sm" disabled={submitting} onClick={() => goToStep(2)}>
                      {t("edit")}
                    </button>
                  </div>
                  <dl className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted">{tb("eventType")}</dt>
                      <dd className="font-semibold">{selectedEventType?.label}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">{tb("city")}</dt>
                      <dd className="font-semibold">{formValues.locationCity}</dd>
                    </div>
                    {formValues.locationVenue.trim() && (
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-muted">{tb("venue")}</dt>
                        <dd className="font-semibold">{formValues.locationVenue.trim()}</dd>
                      </div>
                    )}
                    {formValues.message.trim() && (
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-muted">{tb("message")}</dt>
                        <dd className="whitespace-pre-wrap text-ink">{formValues.message.trim()}</dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="grid gap-3 rounded-xl border border-rule bg-paper/60 p-4 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-bold tracking-wider text-muted uppercase">{tb("contactSection")}</p>
                    <button type="button" className="text-link shrink-0 text-sm" disabled={submitting} onClick={() => goToStep(2)}>
                      {t("edit")}
                    </button>
                  </div>
                  <dl className="grid gap-2.5 sm:grid-cols-3">
                    <div>
                      <dt className="text-xs text-muted">{tb("name")}</dt>
                      <dd className="font-semibold break-words">{formValues.clientName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">{tb("email")}</dt>
                      <dd className="font-semibold break-all">{formValues.clientEmail}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">{tb("phone")}</dt>
                      <dd className="font-semibold break-all">{formValues.clientPhone}</dd>
                    </div>
                  </dl>
                </div>

                <div className="border-t border-rule pt-4">
                  <button
                    type="button"
                    className="month-link w-full text-center sm:w-auto"
                    disabled={submitting}
                    onClick={() => goToStep(2)}
                  >
                    <span aria-hidden="true">←</span> {tb("backToDetails")}
                  </button>
                </div>
              </div>

              <aside className="grid gap-5 lg:sticky lg:top-6">
                <div className="panel grid gap-4 border-accent/50">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="status-dot size-2 rounded-full bg-accent" aria-hidden="true" />
                        <p className="text-xs font-bold tracking-wider text-muted uppercase">{tb("reviewSchedule")}</p>
                      </div>
                      <p className="mt-1.5 text-sm font-semibold">{tb("reviewArtist")}: {artistName}</p>
                    </div>
                    <button type="button" className="text-link shrink-0 text-sm" disabled={submitting} onClick={() => goToStep(1)}>
                      {t("edit")}
                    </button>
                  </div>
                  <ul className="divide-y divide-rule border-t border-rule">
                    {selectedEntries.map(([key, interval]) => {
                      const label = longDay.format(atNoon(interval.eventDate));
                      const hours = range(interval.start, interval.end, interval.eventDate);
                      return (
                        <li key={key} className="py-2.5 text-sm">
                          <p className="font-semibold first-letter:uppercase">{label}</p>
                          <p className="text-muted">
                            {t("selectedSummary", { range: hours, duration: duration(interval.end - interval.start) })}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-xs text-muted">{t("timezone")}</p>

                  <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp-field" />
                  {turnstileSiteKey && <TurnstileWidget resetKey={resetKey} siteKey={turnstileSiteKey} />}
                  {errorKey && (
                    <p role="alert" className="text-sm font-semibold text-alert">{tb(errorKey as "failed")}</p>
                  )}

                  <button type="submit" className="primary w-full" disabled={submitting}>
                    {submitting ? tb("submitting") : tb("submit")}
                  </button>
                </div>

                {howItWorksCard}
              </aside>
            </form>
          )}

          {waitlistFallbackSlot && (
            <form
              className="panel grid gap-3"
              onSubmit={(event) => handleWaitlistSubmit(waitlistFallbackSlot, event)}
            >
              <div>
                <h4 className="font-bold tracking-tight">{tw("joinTitle")}</h4>
                <label className="field">{t("waitWindows")}
                  <select value={conflicting.indexOf(waitlistFallbackSlot)} onChange={event=>setWaitlistFallbackSlot(conflicting[Number(event.target.value)])}>
                    {conflicting.map((s,i)=><option key={s.start} value={i}>{longDay.format(atNoon(s.eventDate))} · {range(s.start,s.end,s.eventDate)}</option>)}
                  </select>
                </label>
                <p className="mt-1 text-xs text-muted">{tw("joinHint")}</p>
              </div>
              <fieldset disabled={joiningWaitlist} className="grid gap-3">
                <label className="field">{tb("name")}
                  <input name="clientName" required minLength={2} maxLength={120} autoComplete="name"
                    {...noPasswordManager} defaultValue={formValues.clientName} />
                </label>
                <label className="field">{tb("email")}
                  <input type="email" name="clientEmail" required maxLength={254} autoComplete="email"
                    {...noPasswordManager} defaultValue={formValues.clientEmail} />
                </label>
                <PhoneInput
                  name="clientPhone"
                  label={tb("phone")}
                  countryCodeLabel={tb("countryCode")}
                  locale={locale}
                  defaultValue={formValues.clientPhone}
                  required
                />
                <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp-field" />
                {turnstileSiteKey && <TurnstileWidget resetKey={resetKey} siteKey={turnstileSiteKey} />}
                {waitlistErrorKey && (
                  <div role="alert" className="grid gap-1 text-sm font-semibold text-alert">
                    <p>
                      {waitlistErrorKey === "botCheckFailed" || waitlistErrorKey === "failed"
                        ? tb(waitlistErrorKey as "failed")
                        : tw(waitlistErrorKey as "alreadyOnList")}
                    </p>
                    {waitlistErrorKey === "alreadyBooked" && (
                      <Link href="/my-bookings" className="text-link w-fit text-xs">
                        {tw("checkMyBookings")} <span aria-hidden="true">→</span>
                      </Link>
                    )}
                  </div>
                )}
                <button type="submit" className="primary w-full" disabled={joiningWaitlist}>
                  {joiningWaitlist ? tw("joining") : tw("joinButton")}
                </button>
              </fieldset>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
