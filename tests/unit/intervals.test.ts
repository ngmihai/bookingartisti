import { expect, test } from "vitest";
import { dateStatus, subtract, type Interval } from "../../src/server/booking/intervals";

const range = (start: number, end: number): Interval => ({ start, end });
const open = [range(10, 40)];

test("subtraction unions unsorted, adjacent and nested intervals without modifying the inputs", () => {
  const windows = Object.freeze([range(40, 50), range(0, 12), range(12, 15), range(2, 5)]);
  const blocks = Object.freeze([range(42, 51), range(3, 8), range(6, 11), range(-2, 1), range(5, 6)]);
  expect(subtract(windows, blocks)).toEqual([range(1, 3), range(11, 15), range(40, 42)]);
});

test("one block can cross closed gaps without opening new ones", () => {
  expect(subtract([range(1, 3), range(5, 9), range(10, 15)], [range(2, 12)]))
    .toEqual([range(1, 2), range(12, 15)]);
});

test.each([
  { why: "closed", windows: [], hard: [], soft: [], status: "unavailable", free: [] },
  { why: "zero length", windows: [range(1, 1)], hard: [], soft: [], status: "unavailable", free: [] },
  { why: "untouched", windows: open, hard: [], soft: [], status: "available", free: open },
  { why: "touching ends", windows: open, hard: [range(0, 10), range(40, 50)], soft: [], status: "available", free: open },
  { why: "empty block", windows: open, hard: [range(18, 18)], soft: [], status: "available", free: open },
  { why: "only soft, room remains", windows: open, hard: [], soft: [range(12, 30)], status: "available", free: [range(30, 40)] },
  { why: "confirmed, exact fit", windows: open, hard: [range(20, 30)], soft: [], status: "partial", free: [range(10, 20), range(30, 40)] },
  { why: "both, room remains", windows: open, hard: [range(4, 15)], soft: [range(25, 36)], status: "partial", free: [range(15, 25)] },
  { why: "soft takes last fit", windows: open, hard: [range(24, 40)], soft: [range(15, 16)], status: "pending", free: [] },
  { why: "soft covers all", windows: open, hard: [], soft: [range(1, 50)], status: "pending", free: [] },
  { why: "confirmed leaves fragments", windows: open, hard: [range(19, 31)], soft: [range(12, 14)], status: "unavailable", free: [] },
  { why: "block outside split hours", windows: [range(1, 11), range(20, 25)], hard: [range(11, 20)], soft: [], status: "available", free: [range(1, 11)] },
])("$why → $status", ({ windows, hard, soft, status, free }) => {
  expect(dateStatus(windows, hard, soft, 10)).toEqual({ status, free });
});

test("an off-grid hold can remove the last selectable start, despite enough raw minutes", () => {
  expect(dateStatus(open, [], [range(10, 29)], 10, { stepMs: 15 })).toEqual({ status: "pending", free: [] });
  expect(dateStatus(open, [], [range(10, 29)], 10, { stepMs: 5 }))
    .toEqual({ status: "available", free: [range(30, 40)] });
});

test("the grid stays anchored to each opening, even after pruning past time and unavailable minutes", () => {
  expect(dateStatus([range(0, 20), range(32, 60)], [range(31, 38)], [], 10, { stepMs: 5, now: 3 }))
    .toEqual({ status: "partial", free: [range(5, 20), range(42, 60)] });
});

test("invalid minimum lengths and steps cannot manufacture a free slot", () => {
  expect(() => dateStatus(open, [], [], 0)).toThrow();
  expect(() => dateStatus(open, [], [], 1, { stepMs: -1 })).toThrow();
});
