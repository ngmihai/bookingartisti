import { normalizeCity } from "./cities";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import type { availabilityRules, bookingSlots, dateOverrides } from "../db/schema";
import { eventDateAt, eventDay, localInstant } from "./event-day";
import { dateStatus, overlaps, subtract, union, type Interval } from "./intervals";

const minute = 60_000;
const nonnegative = z.int32().nonnegative();
const positive = z.int32().positive();

type Buffers = {
  bufferBeforeMin?: number | null;
  bufferAfterMin?: number | null;
  travelBufferMin?: number | null;
};
type WeeklyRule = Omit<typeof availabilityRules.$inferSelect, "id" | "artistId" | "validFrom" | "validTo"> & {
  validFrom?: string | null;
  validTo?: string | null;
};
type Override = Buffers & {
  eventDate: string;
  kind: typeof dateOverrides.$inferSelect.kind;
  dayCutoff?: string | null;
  intervals?: readonly Interval[];
};
export type Schedule = {
  global?: Buffers & { dayCutoff?: string; minGigMinutes?: number; slotStepMinutes?: number };
  artist?: Buffers & {
    dayCutoff?: string | null;
    minGigMinutes?: number | null;
    leadTimeDays?: number | null;
    maxAdvanceDays?: number | null;
  } | null;
  weekly?: readonly WeeklyRule[];
  overrides?: readonly Override[];
};
export type Slot = {
  status: typeof bookingSlots.$inferSelect.status;
  eventRange: Interval;
  blockedRange: Interval;
  city: string;
  expiresAt?: number | null;
  isWaitlistOffer?: boolean;
};

function weeklyWindows(date: Temporal.PlainDate, day: Interval, rules: readonly WeeklyRule[]) {
  const eventDate = date.toString();
  const tomorrow = date.add({ days: 1 });
  const open: Interval[] = [];
  const breaks: Interval[] = [];
  for (const rule of rules) {
    if (rule.weekday !== date.dayOfWeek || (rule.validFrom && eventDate < rule.validFrom)
      || (rule.validTo && eventDate > rule.validTo)) continue;

    const target = rule.isAvailable ? open : breaks;
    const { windowStart, windowEnd } = rule;
    if (windowStart === null && windowEnd === null) {
      target.push(day);
      continue;
    }
    if (!windowStart || !windowEnd) throw new RangeError("Incomplete weekly window");
    const order = Temporal.PlainTime.compare(windowStart, windowEnd);
    if (!order) continue;
    // An early morning shift belongs to the following civil date.
    const first = localInstant(date, windowStart);
    const overnight = first < day.start;
    const start = overnight ? localInstant(tomorrow, windowStart) : first;
    const end = localInstant(overnight || order > 0 ? tomorrow : date, windowEnd);
    target.push({ start, end: Math.min(end, day.end) });
  }
  return subtract(open, breaks);
}

export function resolveSchedule(eventDate: string, now: number, schedule: Schedule) {
  const { global, artist, weekly = [], overrides = [] } = schedule;
  const cutoffs = { global: global?.dayCutoff, artist: artist?.dayCutoff, overrides };
  const day = eventDay(eventDate, cutoffs);
  const date = Temporal.PlainDate.from(eventDate);
  const today = Temporal.PlainDate.from(eventDateAt(now, cutoffs));
  const daysAhead = today.until(date).days;
  const lead = nonnegative.parse(artist?.leadTimeDays ?? 0);
  const limit = artist?.maxAdvanceDays == null ? Infinity : nonnegative.parse(artist.maxAdvanceDays);
  const override = overrides.find((item) => item.eventDate === eventDate);
  let windows: Interval[] = [];
  if (daysAhead >= lead && daysAhead <= limit) {
    if (!override) windows = weeklyWindows(date, day, weekly);
    else if (override.kind === "available") windows = [day];
    else if (override.kind === "custom_intervals") {
      windows = union((override.intervals ?? []).map(({ start, end }) => ({
        start: Math.max(start, day.start), end: Math.min(end, day.end),
      })));
    }
  }

  const buffer = (key: keyof Buffers) => nonnegative.parse(override?.[key] ?? artist?.[key] ?? global?.[key] ?? 0);
  return {
    now, day, windows,
    minGigMinutes: positive.parse(artist?.minGigMinutes ?? global?.minGigMinutes ?? 60),
    slotStepMinutes: positive.parse(global?.slotStepMinutes ?? 30),
    beforeMs: buffer("bufferBeforeMin") * minute,
    afterMs: buffer("bufferAfterMin") * minute,
    travelMs: buffer("travelBufferMin") * minute,
  };
}

function cityKey(city: string) {
  return normalizeCity(city);
}

export function dayAvailability(schedule: ReturnType<typeof resolveSchedule>, slots: readonly Slot[], city?: string) {
  const confirmed: Interval[] = [];
  const soft: Interval[] = [];
  const destination = city && cityKey(city);
  for (const slot of slots) {
    const hard = slot.status === "confirmed";
    if (!hard) {
      const softStatus = ["inquiry", "held", "contract_signed"].includes(slot.status)
        || (slot.status === "draft" && Boolean(slot.isWaitlistOffer));
      if (!softStatus) continue;
      if (slot.expiresAt != null && slot.expiresAt <= schedule.now) continue;
    }
    const transfer = destination && destination !== cityKey(slot.city) && overlaps(slot.eventRange, schedule.day)
      ? schedule.travelMs : 0;
    // The stored range already covers this booking's commitments. An earlier
    // candidate needs time to tear down; a later one needs time to set up.
    const block = {
      start: slot.blockedRange.start - schedule.afterMs - transfer,
      end: slot.blockedRange.end + schedule.beforeMs + transfer,
    };
    if (hard) confirmed.push(block);
    else soft.push(block);
  }
  return dateStatus(schedule.windows, confirmed, soft, schedule.minGigMinutes * minute, {
    stepMs: schedule.slotStepMinutes * minute, now: schedule.now,
  });
}
