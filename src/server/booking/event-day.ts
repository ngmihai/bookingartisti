import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import type { Interval } from "./intervals";

const zone = "Europe/Bucharest";
export const eventDateSchema = z.iso.date();
export const cutoffSchema = z.string().regex(/^(?:0\d|1[01]):[0-5]\d(?::00)?$/);

type Cutoffs = {
  global?: string;
  artist?: string | null;
  overrides?: readonly { eventDate: string; dayCutoff?: string | null }[];
};

export function localInstant(date: Temporal.PlainDate, time: string) {
  return date.toPlainDateTime(time).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
}

function boundary(date: Temporal.PlainDate, settings: Cutoffs) {
  const override = settings.overrides?.find((item) => item.eventDate === date.toString());
  const cutoff = override?.dayCutoff ?? settings.artist ?? settings.global ?? "04:00";
  return localInstant(date, cutoffSchema.parse(cutoff));
}

export function eventDay(eventDate: string, settings: Cutoffs = {}): Interval {
  const date = Temporal.PlainDate.from(eventDateSchema.parse(eventDate));
  return { start: boundary(date, settings), end: boundary(date.add({ days: 1 }), settings) };
}

export function localDateAt(instant: number) {
  return Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(zone).toPlainDate();
}

export function eventDateAt(instant: number, settings: Cutoffs = {}) {
  const local = localDateAt(instant);
  return (instant < boundary(local, settings) ? local.subtract({ days: 1 }) : local).toString();
}
