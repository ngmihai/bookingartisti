import { expect, test } from "vitest";
import { isNextLocalDay, slotChoices } from "../../src/server/booking/choices";

test("a free interval offers every step-aligned start that can still hold the minimum gig", () => {
  expect(slotChoices({ start: 0, end: 180 }, 30, 60)).toEqual([
    { start: 0, ends: [60, 90, 120, 150, 180] },
    { start: 30, ends: [90, 120, 150, 180] },
    { start: 60, ends: [120, 150, 180] },
    { start: 90, ends: [150, 180] },
    { start: 120, ends: [180] },
  ]);
});

test("an exact minimum is one choice, and a shorter gap offers none", () => {
  expect(slotChoices({ start: 10, end: 70 }, 30, 60)).toEqual([{ start: 10, ends: [70] }]);
  expect(slotChoices({ start: 10, end: 69 }, 30, 60)).toEqual([]);
});

test("non-step-aligned ends stop at the last full step inside the window", () => {
  expect(slotChoices({ start: 0, end: 110 }, 30, 60)).toEqual([
    { start: 0, ends: [60, 90] },
    { start: 30, ends: [90] },
  ]);
});

test("invalid step or minimum duration throws a RangeError", () => {
  expect(() => slotChoices({ start: 0, end: 120 }, 0, 60)).toThrow(RangeError);
  expect(() => slotChoices({ start: 0, end: 120 }, 30, -1)).toThrow(RangeError);
  expect(() => slotChoices({ start: 0, end: 120 }, 1.5, 60)).toThrow(RangeError);
});

test("isNextLocalDay detects overnight Bucharest instants including DST transitions", () => {
  expect(isNextLocalDay(Date.parse("2026-12-13T21:59:00Z"), "2026-12-13")).toBe(false); // 23:59 EET
  expect(isNextLocalDay(Date.parse("2026-12-13T22:00:00Z"), "2026-12-13")).toBe(true); // 00:00 EET next day
  expect(isNextLocalDay(Date.parse("2026-12-14T02:00:00Z"), "2026-12-13")).toBe(true); // 04:00 EET next day
  // Spring DST: 2027-03-28 03:00 jumps to 04:00 EEST; 2027-03-27T22:00Z is 00:00 EET on 2027-03-28.
  expect(isNextLocalDay(Date.parse("2027-03-27T21:30:00Z"), "2027-03-27")).toBe(false);
  expect(isNextLocalDay(Date.parse("2027-03-27T22:00:00Z"), "2027-03-27")).toBe(true);
  // Autumn DST: 2027-10-31 04:00 repeats 03:00 EET.
  expect(isNextLocalDay(Date.parse("2027-10-31T01:30:00Z"), "2027-10-30")).toBe(true);
});
