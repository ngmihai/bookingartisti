import { describe, expect, test } from "vitest";
import { dayAvailability, resolveSchedule, type Schedule, type Slot } from "../../src/server/booking/availability";

// Saturday, UTC+2. Keep fixture instants independent of the time library.
const date = "2026-12-19";
const now = Date.parse("2026-12-17T12:00Z");
const at = (clock: string) => Date.parse(`2026-12-19T${clock}+02:00`);
const next = (clock: string) => Date.parse(`2026-12-20T${clock}+02:00`);
const hours = (start: string, end: string) => ({ start: at(start), end: at(end) });
const saturday = { weekday: 6, isAvailable: true, windowStart: "16:00", windowEnd: "23:00" };
const weekly = [saturday];
const gig: Slot = {
  status: "confirmed", city: "Brașov", eventRange: hours("18:00", "20:00"), blockedRange: hours("18:00", "20:00"),
};

function plan(changes: Schedule = {}, instant = now) {
  return resolveSchedule(date, instant, { weekly, ...changes });
}

describe("weekly hours and overrides", () => {
  test("closed without a matching ISO weekday, including rules outside their inclusive date limits", () => {
    expect(plan({ weekly: [] }).windows).toEqual([]);
    expect(plan({ weekly: [
      { ...saturday, weekday: 7 },
      { ...saturday, validFrom: "2026-12-20" },
      { ...saturday, validTo: "2026-12-18" },
    ] }).windows).toEqual([]);
    expect(plan({ weekly: [{ ...saturday, validFrom: date, validTo: date }] }).windows)
      .toEqual([hours("16:00", "23:00")]);
  });

  test("unions weekly shifts and subtracts breaks regardless of row order", () => {
    expect(plan({ weekly: [
      { ...saturday, isAvailable: false, windowStart: "17:00:00", windowEnd: "17:30:00" },
      { ...saturday, windowStart: "14:00", windowEnd: "16:30" },
      saturday,
    ] }).windows).toEqual([hours("14:00", "17:00"), hours("17:30", "23:00")]);
  });

  test("overnight and early morning clock times belong to Saturday until its next cutoff", () => {
    expect(plan({ weekly: [
      { ...saturday, windowEnd: "01:00" },
      { ...saturday, windowStart: "02:00", windowEnd: "04:00" },
    ] }).windows).toEqual([
      { start: at("16:00"), end: next("01:00") },
      { start: next("02:00"), end: next("04:00") },
    ]);
  });

  test("an earlier next-day cutoff clips a weekly shift, without extending an empty window", () => {
    expect(plan({
      weekly: [{ ...saturday, windowEnd: "04:00" }, { ...saturday, windowStart: "12:00", windowEnd: "12:00" }],
      overrides: [{ eventDate: "2026-12-20", kind: "blocked", dayCutoff: "02:00" }],
    }).windows).toEqual([{ start: at("16:00"), end: next("02:00") }]);
  });

  test("custom UTC intervals replace the weekly pattern, including an empty override", () => {
    const custom = { eventDate: date, kind: "custom_intervals" } as const;
    expect(plan({ overrides: [custom] }).windows).toEqual([]);
    expect(plan({ overrides: [{ ...custom, dayCutoff: "06:00", intervals: [
      hours("05:00", "08:00"), hours("10:00", "12:00"), hours("10:30", "11:30"),
      { start: next("03:00"), end: next("05:00") },
    ] }] }).windows).toEqual([
      hours("06:00", "08:00"), hours("10:00", "12:00"), { start: next("03:00"), end: next("04:00") },
    ]);
  });

  test("blocked overrides close a working day; available reopens an off day from cutoff to cutoff", () => {
    expect(plan({ overrides: [{ eventDate: date, kind: "blocked" }] }).windows).toEqual([]);
    expect(plan({
      weekly: [], artist: { dayCutoff: "05:00" },
      overrides: [{ eventDate: date, kind: "available", dayCutoff: "06:00" }],
    }).windows).toEqual([{ start: at("06:00"), end: next("05:00") }]);
  });

  test("lead time and maximum advance count local event dates, including a changed cutoff today", () => {
    const instant = Date.parse("2026-12-18T05:30+02:00");
    const settings = { artist: { leadTimeDays: 2, maxAdvanceDays: 2 } };
    expect(plan(settings, instant).windows).toEqual([]);
    expect(plan({ ...settings, overrides: [
      { eventDate: "2026-12-18", kind: "available", dayCutoff: "06:00" },
    ] }, instant).windows).toEqual([hours("16:00", "23:00")]);
    expect(plan({ artist: { maxAdvanceDays: 1 } }).windows).toEqual([]);
    expect(plan({}, next("04:00")).windows).toEqual([]);
  });

  test("today's starts advance to the next configured step, not the current second", () => {
    const today = plan({ global: { slotStepMinutes: 15 } }, at("16:31"));
    expect(dayAvailability(today, []).free).toEqual([hours("16:45", "23:00")]);
    expect(dayAvailability(plan({}, at("22:01")), []).status).toBe("unavailable");
  });

  test.each([
    ["2027-03-27", "2027-03-28T01:00Z", "unavailable"],
    ["2027-10-30", "2027-10-31T02:00Z", "available"],
  ])("a 02:00–04:00 overnight window on %s measures elapsed time across the clock change", (day, end, status) => {
    const schedule = resolveSchedule(day, now, {
      weekly: [{ ...saturday, windowStart: "02:00", windowEnd: "04:00" }],
      artist: { minGigMinutes: 120 },
    });
    expect(schedule.windows[0].end).toBe(Date.parse(end));
    expect(dayAvailability(schedule, []).status).toBe(status);
  });
});

describe("bookable time", () => {
  test.each(["inquiry", "held", "contract_signed"] as const)("%s only makes the day pending when nothing fits", (status) => {
    const soft = { ...gig, status, expiresAt: now + 1 };
    expect(dayAvailability(plan(), [soft])).toEqual({
      status: "available", free: [hours("16:00", "18:00"), hours("20:00", "23:00")],
    });
    expect(dayAvailability(plan({ artist: { minGigMinutes: 181 } }), [soft]).status).toBe("pending");
    expect(dayAvailability(plan(), [{ ...soft, expiresAt: now }]).free).toEqual([hours("16:00", "23:00")]);
  });

  test.each(["draft", "cancelled", "declined", "expired", "completed"] as const)("%s does not block time", (status) => {
    expect(dayAvailability(plan(), [{ ...gig, status }])).toEqual({ status: "available", free: [hours("16:00", "23:00")] });
  });

  test("the artist minimum overrides the global minimum; hard and soft ranges have distinct effects", () => {
    const soft = { ...gig, status: "held", blockedRange: hours("20:00", "23:00"), expiresAt: now + 100 } as const;
    const global = { minGigMinutes: 150 };
    expect(dayAvailability(plan({ global }), [gig, soft]).status).toBe("pending");
    expect(dayAvailability(plan({ global, artist: { minGigMinutes: 120 } }), [gig, soft]))
      .toEqual({ status: "partial", free: [hours("16:00", "18:00")] });
  });

  test("a spill-over blocks only the next window it actually intersects", () => {
    const schedule = plan({ overrides: [{ eventDate: date, kind: "available" }] });
    const start = Date.parse("2026-12-18T23:00+02:00");
    const spill = (end: number) => ({ ...gig, eventRange: { start, end }, blockedRange: { start, end } });
    expect(dayAvailability(schedule, [spill(at("04:00"))]).status).toBe("available");
    expect(dayAvailability(schedule, [spill(at("05:00"))])).toEqual({
      status: "partial", free: [{ start: at("05:00"), end: next("04:00") }],
    });
  });

  test("preserves the stored block and reserves the new gig's own setup and teardown on opposite sides", () => {
    const padded = { ...gig, blockedRange: hours("17:30", "20:30") };
    expect(dayAvailability(plan(), [padded]).free).toEqual([hours("16:00", "17:30"), hours("20:30", "23:00")]);
    const schedule = plan({ global: { bufferBeforeMin: 30, bufferAfterMin: 60 }, artist: { bufferAfterMin: 0 } });
    expect(dayAvailability(schedule, [padded]).free).toEqual([hours("16:00", "17:30"), hours("21:00", "23:00")]);
  });

  test("date buffers beat artist buffers, including zero; travel adds one transfer for a different city", () => {
    const schedule = plan({
      global: { bufferBeforeMin: 30, bufferAfterMin: 60 },
      artist: { bufferBeforeMin: 60, bufferAfterMin: 60, travelBufferMin: 120 },
      overrides: [{ eventDate: date, kind: "custom_intervals", intervals: [hours("15:00", "23:00")],
        bufferBeforeMin: 0, bufferAfterMin: 30, travelBufferMin: 60 }],
    });
    const local = [hours("15:00", "17:30"), hours("20:00", "23:00")];
    expect(dayAvailability(schedule, [gig]).free).toEqual(local);
    expect(dayAvailability(schedule, [gig], " BRAȘOV ").free).toEqual(local);
    expect(dayAvailability(schedule, [gig], "Sibiu").free)
      .toEqual([hours("15:00", "16:30"), hours("21:00", "23:00")]);
  });

  test("a block entirely on the prior event day incurs no extra intercity transfer", () => {
    const schedule = plan({ artist: { travelBufferMin: 60 }, overrides: [{ eventDate: date, kind: "available" }] });
    const prior = hours("02:00", "04:00");
    expect(dayAvailability(schedule, [{ ...gig, eventRange: prior, blockedRange: prior }], "Sibiu").status)
      .toBe("available");
  });

  test("rejects negative padding instead of shrinking a confirmed block", () => {
    expect(() => plan({ artist: { bufferBeforeMin: -5 } })).toThrow();
  });
});
