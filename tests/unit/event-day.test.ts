import { expect, test } from "vitest";
import { eventDateAt, eventDay } from "../../src/server/booking/event-day";

test.each([
  ["2026-12-13", "2026-12-13T02:00Z", "2026-12-14T02:00Z", 24],
  ["2027-03-27", "2027-03-27T02:00Z", "2027-03-28T01:00Z", 23],
  ["2027-10-30", "2027-10-30T01:00Z", "2027-10-31T02:00Z", 25],
  ["2028-02-29", "2028-02-29T02:00Z", "2028-03-01T02:00Z", 24],
] as const)("Bucharest day %s uses two local cutoffs (%s to %s, %i hours)", (date, start, end, hours) => {
  const day = eventDay(date);
  expect(day).toEqual({ start: Date.parse(start), end: Date.parse(end) });
  expect(day.end - day.start).toBe(hours * 3_600_000);
});

test("a date override shifts the shared boundary; null falls through to artist, then global", () => {
  const settings = {
    global: "03:00:00", artist: "05:00:00",
    overrides: [
      { eventDate: "2026-12-31", dayCutoff: "06:00" },
      { eventDate: "2027-01-01", dayCutoff: null },
    ],
  };
  const day = eventDay("2026-12-31", settings);
  expect(day).toEqual({ start: Date.parse("2026-12-31T04:00Z"), end: Date.parse("2027-01-01T03:00Z") });
  expect(eventDay("2026-12-30", settings).end).toBe(day.start);
  expect(eventDay("2027-01-01", settings).start).toBe(day.end);
  expect(eventDay("2027-01-01", { ...settings, artist: null }).start).toBe(Date.parse("2027-01-01T01:00Z"));
  expect(eventDateAt(day.start - 1, settings)).toBe("2026-12-30");
  expect(eventDateAt(day.start, settings)).toBe("2026-12-31");
  expect(eventDateAt(day.end, settings)).toBe("2027-01-01");
});

test("missing 03:30 in spring moves forward to 04:30; repeated 03:30 in autumn uses the first occurrence", () => {
  const settings = { global: "03:30" };
  expect(eventDay("2027-03-28", settings).start).toBe(Date.parse("2027-03-28T01:30Z"));
  expect(eventDateAt(Date.parse("2027-03-28T01:20Z"), settings)).toBe("2027-03-27");
  expect(eventDay("2027-10-31", settings).start).toBe(Date.parse("2027-10-31T00:30Z"));
  expect(eventDateAt(Date.parse("2027-10-31T01:10Z"), settings)).toBe("2027-10-31");
});

test.each(["12:00", "24:00", "04:60", "04:00Z", ""])("rejects invalid cutoff %s", (artist) => {
  expect(() => eventDay("2027-01-01", { artist })).toThrow();
});

test("rejects a malformed date instead of silently converting timestamps to a calendar date", () => {
  expect(() => eventDay("2027-02-29")).toThrow();
  expect(() => eventDay("2027-01-01T23:12Z")).toThrow();
});
