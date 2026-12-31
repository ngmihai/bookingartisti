"use client";

import { OverlayClose } from "@/components/ui/overlay-close";
import { Temporal } from "@js-temporal/polyfill";
import { useLocale } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const zone = "Europe/Bucharest";
const emptySubscribe = () => () => {};

function useIsClient() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

function CalendarIcon({ className = "size-4 shrink-0 text-muted" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M8 2.5v4M16 2.5v4M3 9.5h18" />
    </svg>
  );
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-4"
    >
      <path d={direction === "left" ? "m15 18-6-6 6-6" : "m9 6 6 6-6 6"} />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      className="size-3.5"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

type DesktopStyle = {
  top?: number;
  bottom?: number;
  left: number;
};

function computePopoverStyle(trigger: HTMLElement): DesktopStyle {
  const rect = trigger.getBoundingClientRect();
  const margin = 12;
  const gap = 8;
  const popoverWidth = 312;
  const popoverHeight = 390;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(margin, Math.min(rect.right - popoverWidth, vw - popoverWidth - margin));
  const spaceBelow = vh - rect.bottom - gap - margin;
  if (spaceBelow >= popoverHeight || spaceBelow >= rect.top - gap - margin) {
    return { top: rect.bottom + gap, left };
  }
  return { bottom: vh - rect.top + gap, left };
}

function parsePlainDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value);
  } catch {
    return null;
  }
}

function epochNoon(date: Temporal.PlainDate) {
  return date.toPlainDateTime("12:00").toZonedDateTime(zone).epochMilliseconds;
}

function buildMonthGrid(month: Temporal.PlainYearMonth): { date: Temporal.PlainDate; outside: boolean }[] {
  const first = month.toPlainDate({ day: 1 });
  const lead = first.dayOfWeek - 1; // Monday = 1 -> 0
  const start = first.subtract({ days: lead });
  const totalCells = Math.ceil((lead + month.daysInMonth) / 7) * 7;
  return Array.from({ length: totalCells }, (_, index) => {
    const date = start.add({ days: index });
    return { date, outside: date.year !== month.year || date.month !== month.month };
  });
}

export function DatePicker({
  label,
  name,
  value,
  min,
  max,
  placeholder,
  clearLabel,
  nextSaturdayLabel,
  onChange,
  disabled = false,
  required = false,
  variant = "finder",
  className,
}: {
  label?: string;
  name?: string;
  value: string;
  min?: string;
  max?: string;
  placeholder: string;
  clearLabel: string;
  nextSaturdayLabel?: string;
  onChange: (isoDate: string) => void;
  disabled?: boolean;
  required?: boolean;
  variant?: "finder" | "pill" | "field";
  className?: string;
}) {
  const isClient = useIsClient();
  const locale = useLocale();
  const dialogId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const today = useMemo(() => Temporal.Now.plainDateISO(zone), []);
  const minDate = useMemo(() => parsePlainDate(min), [min]);
  const maxDate = useMemo(() => parsePlainDate(max), [max]);
  const selectedDate = useMemo(() => parsePlainDate(value), [value]);

  const [open, setOpen] = useState(false);
  const [parentDialog, setParentDialog] = useState<HTMLDialogElement | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [style, setStyle] = useState<DesktopStyle | null>(null);
  const [viewMonth, setViewMonth] = useState<Temporal.PlainYearMonth>(
    () => (selectedDate ?? minDate ?? today).toPlainYearMonth(),
  );

  const shortFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: zone, day: "numeric", month: "short", year: "numeric" }),
    [locale],
  );
  const longFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    [locale],
  );
  const monthFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: zone, month: "long", year: "numeric" }),
    [locale],
  );
  const weekdayFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "short" }),
    [locale],
  );

  // Build Monday-first 2-letter weekday headers from a known Monday (2026-01-05).
  const weekdayLabels = useMemo(() => {
    const monday = Temporal.PlainDate.from("2026-01-05");
    return Array.from({ length: 7 }, (_, i) =>
      weekdayFormatter.format(epochNoon(monday.add({ days: i }))).replace(/\.$/, "").slice(0, 2),
    );
  }, [weekdayFormatter]);

  const nextSaturday = useMemo(() => {
    const daysUntilSat = (6 - today.dayOfWeek + 7) % 7 || 7;
    const candidate = today.add({ days: daysUntilSat });
    if (minDate && Temporal.PlainDate.compare(candidate, minDate) < 0) return null;
    if (maxDate && Temporal.PlainDate.compare(candidate, maxDate) > 0) return null;
    return candidate;
  }, [today, minDate, maxDate]);

  const cells = useMemo(() => buildMonthGrid(viewMonth), [viewMonth]);

  const canPrev = !minDate || Temporal.PlainYearMonth.compare(viewMonth, minDate.toPlainYearMonth()) > 0;
  const canNext = !maxDate || Temporal.PlainYearMonth.compare(viewMonth, maxDate.toPlainYearMonth()) < 0;

  function isDisabled(date: Temporal.PlainDate) {
    if (minDate && Temporal.PlainDate.compare(date, minDate) < 0) return true;
    if (maxDate && Temporal.PlainDate.compare(date, maxDate) > 0) return true;
    return false;
  }

  function closePopover(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }

  function openPopover() {
    if (disabled) return;
    // The browser makes portals outside a modal dialog inert.
    setParentDialog(triggerRef.current?.closest("dialog") ?? null);
    const mobile = window.innerWidth < 640;
    setIsMobile(mobile);
    if (!mobile && triggerRef.current) {
      setStyle(computePopoverStyle(triggerRef.current));
    } else {
      setStyle(null);
    }
    const anchor = selectedDate ?? (minDate && Temporal.PlainDate.compare(today, minDate) < 0 ? minDate : today);
    setViewMonth(anchor.toPlainYearMonth());
    setOpen(true);
  }

  function pickDate(date: Temporal.PlainDate) {
    if (isDisabled(date)) return;
    onChange(date.toString());
    closePopover(true);
  }

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePopover(true);
      }
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      closePopover(false);
    }

    function syncPosition() {
      const mobile = window.innerWidth < 640;
      setIsMobile(mobile);
      if (!mobile && triggerRef.current) {
        setStyle(computePopoverStyle(triggerRef.current));
      } else {
        setStyle(null);
      }
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
    };
  }, [open]);

  const formattedValue = selectedDate ? shortFormatter.format(epochNoon(selectedDate)) : "";

  const triggerClasses =
    className ??
    (variant === "finder"
      ? "finder-field finder-choice"
      : variant === "pill"
        ? "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-rule bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-ink hover:bg-control"
        : "flex h-[2.875rem] w-full cursor-pointer items-center justify-between gap-2 rounded-[0.65rem] border border-outline bg-input px-3.5 text-left text-base font-normal text-ink transition-colors hover:border-ink focus-visible:border-ink focus-visible:outline-none");

  const monthHeading = monthFormatter.format(epochNoon(viewMonth.toPlainDate({ day: 1 })));

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={label ? (formattedValue ? `${label}: ${formattedValue}` : label) : placeholder}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? dialogId : undefined}
        data-state={open ? "open" : "closed"}
        className={triggerClasses}
        onClick={() => (open ? closePopover(false) : openPopover())}
      >
        {variant === "finder" ? (
          <>
            {label && <span className="finder-label">{label}</span>}
            <span className="finder-value">
              <span className={formattedValue ? "truncate font-medium text-ink tabular-nums" : "truncate text-muted"}>
                {formattedValue || placeholder}
              </span>
              <CalendarIcon />
            </span>
          </>
        ) : (
          <>
            <span className="inline-flex min-w-0 items-center gap-2">
              <CalendarIcon />
              <span className={formattedValue ? "truncate font-medium text-ink tabular-nums" : "truncate text-muted"}>
                {formattedValue || placeholder}
              </span>
            </span>
            {label && variant === "pill" && !formattedValue && (
              <span className="sr-only">{label}</span>
            )}
          </>
        )}
      </button>

      {isClient &&
        open &&
        createPortal(
          <>
            {isMobile && (
              <div
                aria-hidden="true"
                className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px]"
                onClick={() => closePopover(true)}
              />
            )}
            <div
              ref={panelRef}
              id={dialogId}
              role="dialog"
              aria-modal={isMobile || undefined}
              aria-label={label || placeholder}
              className={
                isMobile
                  ? "ui-popover fixed inset-x-0 bottom-0 z-[70] rounded-t-3xl border-t border-rule bg-surface p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
                  : "ui-popover fixed z-[70] w-[19.5rem] rounded-2xl border border-rule bg-surface p-4 shadow-2xl"
              }
              style={!isMobile && style ? style : undefined}
            >
              {isMobile && (
                <>
                  <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-rule" aria-hidden="true" />
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="text-base font-bold tracking-tight text-ink">{label || placeholder}</span>
                    <OverlayClose onClose={() => closePopover(true)} />
                  </div>
                </>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!canPrev}
                  aria-label="‹"
                  onClick={() => setViewMonth((m) => m.subtract({ months: 1 }))}
                  className="grid size-9 cursor-pointer place-items-center rounded-lg border border-rule bg-paper text-ink transition-colors hover:bg-control disabled:cursor-default disabled:opacity-30"
                >
                  <Chevron direction="left" />
                </button>
                <span className="text-sm font-bold tracking-tight capitalize text-ink">{monthHeading}</span>
                <button
                  type="button"
                  disabled={!canNext}
                  aria-label="›"
                  onClick={() => setViewMonth((m) => m.add({ months: 1 }))}
                  className="grid size-9 cursor-pointer place-items-center rounded-lg border border-rule bg-paper text-ink transition-colors hover:bg-control disabled:cursor-default disabled:opacity-30"
                >
                  <Chevron direction="right" />
                </button>
              </div>

              {(nextSaturdayLabel && nextSaturday) || (value && !required) ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {nextSaturdayLabel && nextSaturday && (
                    <button
                      type="button"
                      onClick={() => pickDate(nextSaturday)}
                      className="inline-flex min-h-8 cursor-pointer items-center rounded-full border border-rule bg-paper px-3 py-1 text-xs font-semibold text-ink transition-colors hover:border-ink hover:bg-control"
                    >
                      {nextSaturdayLabel}
                    </button>
                  )}
                  {value && !required && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange("");
                        closePopover(true);
                      }}
                      className="ml-auto inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-muted transition-colors hover:bg-control hover:text-ink"
                    >
                      <ClearIcon />
                      {clearLabel}
                    </button>
                  )}
                </div>
              ) : null}

              <div className="mt-3 grid grid-cols-7 gap-1 text-center">
                {weekdayLabels.map((day, idx) => (
                  <span key={idx} className="py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                    {day}
                  </span>
                ))}
              </div>

              <div className="mt-1 grid grid-cols-7 gap-1">
                {cells.map(({ date, outside }) => {
                  const iso = date.toString();
                  const off = isDisabled(date);
                  const isSelected = selectedDate ? Temporal.PlainDate.compare(date, selectedDate) === 0 : false;
                  const isToday = Temporal.PlainDate.compare(date, today) === 0;
                  return (
                    <button
                      key={iso}
                      type="button"
                      data-date={iso}
                      disabled={off}
                      aria-pressed={isSelected}
                      aria-current={isToday ? "date" : undefined}
                      aria-label={longFormatter.format(epochNoon(date))}
                      onClick={() => pickDate(date)}
                      className={`grid h-10 w-full place-items-center rounded-lg text-sm tabular-nums transition-colors sm:h-9 ${
                        isSelected
                          ? "bg-ink font-bold text-paper shadow-xs"
                          : isToday
                            ? "font-bold text-accent ring-1 ring-accent/60 hover:bg-control"
                            : outside
                              ? "text-muted/50 hover:bg-control/60"
                              : "font-medium text-ink hover:bg-control"
                      } ${off ? "cursor-default opacity-25 hover:bg-transparent" : "cursor-pointer"}`}
                    >
                      {date.day}
                    </button>
                  );
                })}
              </div>
            </div>
          </>,
          parentDialog ?? document.body,
        )}
    </>
  );
}
