import { Temporal } from "@js-temporal/polyfill";
import type { Interval } from "./intervals";

const bucharest = "Europe/Bucharest";

// Start times stay on the free interval's own step. Each end leaves room for the minimum gig.
export function slotChoices(range: Interval, stepMs: number, minMs: number) {
  if (![stepMs, minMs].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new RangeError("Step and minimum duration must be positive milliseconds");
  }
  const starts: number[] = [];
  for (let start = range.start; start + minMs <= range.end; start += stepMs) starts.push(start);
  return starts.map((start) => {
    const ends: number[] = [];
    for (let end = start + minMs; end <= range.end; end += stepMs) ends.push(end);
    return { start, ends };
  });
}

export function isNextLocalDay(instant: number, eventDate: string) {
  return Temporal.Instant.fromEpochMilliseconds(instant)
    .toZonedDateTimeISO(bucharest)
    .toPlainDate()
    .toString() > eventDate;
}
