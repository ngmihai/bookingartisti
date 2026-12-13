// Half-open UTC ranges in epoch milliseconds.
export type Interval = { start: number; end: number };
export type DateStatus = "available" | "partial" | "pending" | "unavailable";

export function overlaps(a: Interval, b: Interval) {
  return Math.max(a.start, b.start) < Math.min(a.end, b.end);
}

export function union(ranges: readonly Interval[]) {
  const merged: Interval[] = [];
  for (const { start, end } of ranges.filter((r) => r.start < r.end).sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  return merged;
}

export function subtract(windows: readonly Interval[], blocks: readonly Interval[]) {
  const busy = union(blocks);
  const free: Interval[] = [];
  for (const window of union(windows)) {
    let start = window.start;
    for (const block of busy) {
      if (block.start >= window.end || start >= window.end) break;
      if (block.start > start) free.push({ start, end: block.start });
      start = Math.max(start, block.end);
    }
    if (start < window.end) free.push({ start, end: window.end });
  }
  return free;
}

export function dateStatus(
  windows: readonly Interval[],
  confirmed: readonly Interval[],
  soft: readonly Interval[],
  minSlotMs: number,
  { now = -Infinity, stepMs = 1 }: { now?: number; stepMs?: number } = {},
): { status: DateStatus; free: Interval[] } {
  if (![minSlotMs, stepMs].every((n) => Number.isSafeInteger(n) && n > 0)) {
    throw new RangeError("Minimum duration and step must be positive milliseconds");
  }
  const open = union(windows);
  const touched = confirmed.some((block) => open.some((window) => overlaps(block, window)));
  // Align to the opening, not to the end of a booking. After the first pass
  // each surviving start is already on the same grid for the soft-block pass.
  function remaining(hours: Interval[], blocks: readonly Interval[]) {
    return hours.flatMap((window) => subtract([window], blocks).map(({ start, end }) => {
      const steps = Math.ceil((Math.max(start, now) - window.start) / stepMs);
      return { start: window.start + steps * stepMs, end };
    })).filter(({ start, end }) => end - start >= minSlotMs);
  }
  const hardFree = remaining(open, confirmed);
  if (!hardFree.length) return { status: "unavailable", free: [] };
  const free = remaining(hardFree, soft);
  if (!free.length) return { status: "pending", free };
  return { status: touched ? "partial" : "available", free };
}
