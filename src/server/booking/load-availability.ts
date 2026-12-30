import {destination} from "../../search-schema";
import { Temporal } from "@js-temporal/polyfill";
import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { artistScope, type Actor } from "../artists";
import type { Database } from "../db";
import {
  artists, artistSettings, availabilityRules, bookings, bookingSlots, dateOverrideIntervals,
  dateOverrides, globalSettings, holds, waitlistEntries,
} from "../db/schema";
import { dayAvailability, resolveSchedule, type Schedule, type Slot } from "./availability";
import { eventDateAt, eventDateSchema, localDateAt } from "./event-day";
import { overlaps, type Interval } from "./intervals";

type Reader = Pick<Database, "select">;
export const monthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);

async function loadSchedule(db: Reader, actor: Actor, artistId: string, eventDate: string, now: number) {
  const date = Temporal.PlainDate.from(eventDateSchema.parse(eventDate));
  const [settings] = await db.select({
    global: {
      dayCutoff: globalSettings.dayCutoff, minGigMinutes: globalSettings.minGigMinutes,
      bufferBeforeMin: globalSettings.bufferBeforeMin, bufferAfterMin: globalSettings.bufferAfterMin,
      travelBufferMin: globalSettings.travelBufferMin, slotStepMinutes: globalSettings.slotStepMinutes,
    },
    artist: {
      artistId: artistSettings.artistId, dayCutoff: artistSettings.dayCutoff,
      minGigMinutes: artistSettings.minGigMinutes, leadTimeDays: artistSettings.leadTimeDays,
      maxAdvanceDays: artistSettings.maxAdvanceDays, travelBufferMin: artistSettings.travelBufferMin,
      bufferBeforeMin: artistSettings.bufferBeforeMin, bufferAfterMin: artistSettings.bufferAfterMin,
    },
  }).from(artists).crossJoin(globalSettings).leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
    .where(artistScope(actor, artistId));
  if (!settings) return null;

  // Tomorrow defines the end of the requested day. Today's civil-date cutoff
  // determines which event day the lead and advance limits count from.
  const dates = [eventDate, date.add({ days: 1 }).toString(), localDateAt(now).toString()];
  const [weekly, overrides] = await Promise.all([
    db.select().from(availabilityRules).where(and(
      eq(availabilityRules.artistId, artistId), eq(availabilityRules.weekday, date.dayOfWeek),
    )),
    db.select({
      id: dateOverrides.id, eventDate: dateOverrides.eventDate, kind: dateOverrides.kind,
      dayCutoff: dateOverrides.dayCutoff, bufferBeforeMin: dateOverrides.bufferBeforeMin,
      bufferAfterMin: dateOverrides.bufferAfterMin, travelBufferMin: dateOverrides.travelBufferMin,
    }).from(dateOverrides).where(and(eq(dateOverrides.artistId, artistId), inArray(dateOverrides.eventDate, dates))),
  ]);
  const custom = overrides.find((row) => row.eventDate === eventDate && row.kind === "custom_intervals");
  const intervals = custom ? await db.select({
    start: dateOverrideIntervals.startAt, end: dateOverrideIntervals.endAt,
  }).from(dateOverrideIntervals).where(eq(dateOverrideIntervals.dateOverrideId, custom.id)) : [];
  return resolveSchedule(eventDate, now, {
    ...settings, weekly,
    overrides: overrides.map((row) => row === custom ? {
      ...row, intervals: intervals.map(({ start, end }) => ({ start: start.getTime(), end: end.getTime() })),
    } : row),
  });
}

// Range bounds come from Postgres, never from the denormalized event_date.
// Round outward if a stored block has sub-millisecond precision.
export function bounds(column: typeof bookingSlots.eventRange | typeof bookingSlots.blockedRange) {
  return {
    start: sql<number>`floor(extract(epoch from lower(${column})) * 1000)`.mapWith(Number),
    end: sql<number>`ceil(extract(epoch from upper(${column})) * 1000)`.mapWith(Number),
  };
}

export async function loadAvailability(
  db: Reader, actor: Actor, artistId: string, eventDate: string,
  { now = Date.now(), city }: { now?: number; city?: string } = {},
) {
  const schedule = await loadSchedule(db, actor, artistId, eventDate, now);
  if (!schedule) return null;
  const { day, beforeMs, afterMs, minGigMinutes, slotStepMinutes } = schedule;
  // A proposed booking's own buffers may touch a slot just outside this day.
  const start = new Date(day.start - beforeMs).toISOString();
  const end = new Date(day.end + afterMs).toISOString();
  const slots = schedule.windows.length ? await activeSlots(db,[artistId],start,end) : [];
  const blocks = slots.map((slot) => ({ ...slot, expiresAt: slot.expiresAt?.getTime() }));
  return { ...dayAvailability(schedule, blocks, city), minGigMinutes, slotStepMinutes };
}

export function gigCities(slots: readonly Slot[], day: Interval, windows: readonly Interval[]) {
  const cities = new Map<string, string>();
  for (const slot of slots) {
    if (slot.status !== "confirmed" || !overlaps(slot.eventRange, day)) continue;
    if (!windows.some((window) => overlaps(slot.blockedRange, window))) continue;
    const label = slot.city.trim();
    if (!destination.safeParse(label).success) continue;
    cities.set(label.normalize().toLocaleLowerCase("ro"), label);
  }
  return [...cities.values()];
}

export async function loadMonthAvailability(
  db: Reader, artistId: string, month: string, { now = Date.now(), city }: { now?: number; city?:string } = {},
) {
  if (!monthSchema.safeParse(month).success || !z.uuid().safeParse(artistId).success) return null;
  const [artist] = await scheduleSettings(db,[artistId]);
  if (!artist) return null;

  const yearMonth = Temporal.PlainYearMonth.from(month);
  const first = yearMonth.toPlainDate({ day: 1 });
  const last = first.add({ days: yearMonth.daysInMonth - 1 });
  const offset = first.dayOfWeek - 1;
  const totalCells = 42;
  const trailingCount = totalCells - offset - yearMonth.daysInMonth;
  const gridFirst = first.subtract({ days: offset });
  const gridLast = last.add({ days: trailingCount });
  const todayLocal = localDateAt(now).toString();
  const [weekly, overrides] = await Promise.all([
    db.select().from(availabilityRules).where(eq(availabilityRules.artistId, artist.id)),
    db.select({
      id: dateOverrides.id, eventDate: dateOverrides.eventDate, kind: dateOverrides.kind,
      dayCutoff: dateOverrides.dayCutoff, bufferBeforeMin: dateOverrides.bufferBeforeMin,
      bufferAfterMin: dateOverrides.bufferAfterMin, travelBufferMin: dateOverrides.travelBufferMin,
    }).from(dateOverrides).where(and(
      eq(dateOverrides.artistId, artist.id),
      or(
        and(
          gte(dateOverrides.eventDate, gridFirst.subtract({ days: 1 }).toString()),
          lte(dateOverrides.eventDate, gridLast.add({ days: 1 }).toString()),
        ),
        eq(dateOverrides.eventDate, todayLocal),
      ),
    )),
  ]);
  const customIds = overrides.filter((row) => row.kind === "custom_intervals").map((row) => row.id);
  const stored = customIds.length ? await db.select({
    overrideId: dateOverrideIntervals.dateOverrideId,
    start: dateOverrideIntervals.startAt, end: dateOverrideIntervals.endAt,
  }).from(dateOverrideIntervals).where(inArray(dateOverrideIntervals.dateOverrideId, customIds)) : [];

  const scheduleInput: Schedule = {
    global: artist.global,
    artist: artist.settings,
    weekly,
    overrides: overrides.map((row) => ({
      ...row,
      intervals: stored.filter((interval) => interval.overrideId === row.id)
        .map(({ start, end }) => ({ start: start.getTime(), end: end.getTime() })),
    })),
  };

  const schedules = Array.from({ length: totalCells }, (_, index) => {
    const date = gridFirst.add({ days: index }).toString();
    return { date, schedule: resolveSchedule(date, now, scheduleInput) };
  });

  const hasOpenWindow = schedules.some(({ schedule }) => schedule.windows.length > 0);
  const [slots, waitlistRows] = await Promise.all([
    hasOpenWindow ? (() => {
      const windowStart = Math.min(...schedules.map(({ schedule }) => schedule.day.start - schedule.beforeMs));
      const windowEnd = Math.max(...schedules.map(({ schedule }) => schedule.day.end + schedule.afterMs));
      return activeSlots(db,[artistId],new Date(windowStart).toISOString(),new Date(windowEnd).toISOString());
    })() : Promise.resolve([]),
    db.select({
      eventDate: waitlistEntries.eventDate,
      count: sql<number>`count(*)::int`,
    }).from(waitlistEntries).where(and(
      eq(waitlistEntries.artistId, artist.id),
      inArray(waitlistEntries.status, ["waiting", "offered"]),
      isNotNull(waitlistEntries.emailVerifiedAt),
      gte(waitlistEntries.eventDate, gridFirst.toString()),
      lte(waitlistEntries.eventDate, gridLast.toString()),
    )).groupBy(waitlistEntries.eventDate),
  ]);

  const queueByDate = new Map(waitlistRows.map((row) => [row.eventDate, row.count]));
  const blocks: Slot[] = slots.map((slot) => ({ ...slot, expiresAt: slot.expiresAt?.getTime() }));
  const allDays = schedules.map(({ date, schedule }) => {
    const result = dayAvailability(schedule, blocks, city);
    const cities = result.status === "partial" && artist.showGigCity !== false
      ? gigCities(blocks, schedule.day, schedule.windows) : [];
    const futureWindows = schedule.windows
      .map((w) => ({ start: Math.max(w.start, now), end: w.end }))
      .filter((w) => w.end - w.start >= schedule.minGigMinutes * 60_000);
    const hasConfirmedBlock = blocks.some(
      (b) => b.status === "confirmed" && schedule.windows.some((w) => overlaps(b.blockedRange, w)),
    );
    return {
      date,
      status: result.status,
      free: result.free,
      cities,
      openWindows: futureWindows,
      hasConfirmedBlock,
      queueCount: queueByDate.get(date) ?? 0,
    };
  });

  const leadingDays = allDays.slice(0, offset);
  const days = allDays.slice(offset, offset + yearMonth.daysInMonth);
  const trailingDays = allDays.slice(offset + yearMonth.daysInMonth);

  const today = eventDateAt(now, {
    global: artist.global.dayCutoff,
    artist: artist.settings?.dayCutoff,
    overrides: scheduleInput.overrides,
  });

  return {
    month,
    inquiryHours:artist.inquiryHours,
    today,
    minGigMinutes: schedules[offset].schedule.minGigMinutes,
    slotStepMinutes: schedules[offset].schedule.slotStepMinutes,
    waitlistEnabled: artist.waitlistEnabled !== false,
    leadingDays,
    days,
    trailingDays,
  };
}

function scheduleSettings(db:Reader,ids:string[]) {
  return db.select({
    id: artists.id,
    inquiryHours:sql<number>`coalesce(${artistSettings.inquiryHours},${globalSettings.inquiryHours})`,
    showGigCity: artistSettings.showGigCity,
    waitlistEnabled: artistSettings.waitlistEnabled,
    global: {
      dayCutoff: globalSettings.dayCutoff, minGigMinutes: globalSettings.minGigMinutes,
      bufferBeforeMin: globalSettings.bufferBeforeMin, bufferAfterMin: globalSettings.bufferAfterMin,
      travelBufferMin: globalSettings.travelBufferMin, slotStepMinutes: globalSettings.slotStepMinutes,
    },
    settings: {
      artistId: artistSettings.artistId,
      dayCutoff: artistSettings.dayCutoff, minGigMinutes: artistSettings.minGigMinutes,
      leadTimeDays: artistSettings.leadTimeDays, maxAdvanceDays: artistSettings.maxAdvanceDays,
      bufferBeforeMin: artistSettings.bufferBeforeMin, bufferAfterMin: artistSettings.bufferAfterMin,
      travelBufferMin: artistSettings.travelBufferMin,
    },
  }).from(artists).crossJoin(globalSettings)
    .leftJoin(artistSettings, eq(artistSettings.artistId, artists.id))
    .where(inArray(artists.id, ids));
}

function activeSlots(db:Reader,ids:string[],start:string,end:string) {
  return db.select({
    artistId: bookingSlots.artistId,
    status: bookingSlots.status, city: bookings.locationCity, expiresAt: holds.expiresAt,
    isWaitlistOffer: bookingSlots.isWaitlistOffer,
    blockedRange: bounds(bookingSlots.blockedRange), eventRange: bounds(bookingSlots.eventRange),
  }).from(bookingSlots)
    .innerJoin(bookings, eq(bookings.id, bookingSlots.bookingId))
    .leftJoin(holds, and(eq(holds.bookingId, bookingSlots.bookingId), isNull(holds.releasedAt)))
    .where(and(
      inArray(bookingSlots.artistId, ids),
      or(
        inArray(bookingSlots.status, ["inquiry", "held", "contract_signed", "confirmed"]),
        and(eq(bookingSlots.status, "draft"), eq(bookingSlots.isWaitlistOffer, true)),
      ),
      or(eq(bookingSlots.status, "confirmed"), isNotNull(holds.id)),
      sql`${bookingSlots.blockedRange} && tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)')`,
    ));
}

// Four selects independent of roster size. Use the same cutoff, grid and
// travel calculation as the public calendar and final write.
export async function batchAvailability(db:Reader, ids:string[], date:string, now:number, city?:string) {
  if (!ids.length) return new Map<string,DaySummary>();
  const day=Temporal.PlainDate.from(eventDateSchema.parse(date));
  const dates=[date,day.add({days:1}).toString(),localDateAt(now).toString()];
  const [rows,rules,changes]=await Promise.all([
    scheduleSettings(db,ids),
    db.select().from(availabilityRules).where(and(inArray(availabilityRules.artistId,ids),eq(availabilityRules.weekday,day.dayOfWeek))),
    db.select({override:dateOverrides,hours:dateOverrideIntervals}).from(dateOverrides)
      .leftJoin(dateOverrideIntervals,eq(dateOverrideIntervals.dateOverrideId,dateOverrides.id))
      .where(and(inArray(dateOverrides.artistId,ids),inArray(dateOverrides.eventDate,dates))),
  ]);
  if(!rows.length) return new Map<string,DaySummary>();
  const weekly=Map.groupBy(rules,r=>r.artistId);
  const exceptions=Map.groupBy(changes,r=>r.override.artistId);
  const schedules=rows.map(row=>{
    const grouped=Map.groupBy(exceptions.get(row.id)??[],x=>x.override.id);
    const overrides=[...grouped.values()].map(group=>({...group[0].override,
      intervals:group.flatMap(({hours})=>hours?[{start:hours.startAt.getTime(),end:hours.endAt.getTime()}]:[])}));
    return resolveSchedule(date,now,{global:row.global,artist:row.settings,weekly:weekly.get(row.id),overrides});
  });
  const start=Math.min(...schedules.map(s=>s.day.start-s.beforeMs));
  const end=Math.max(...schedules.map(s=>s.day.end+s.afterMs));
  const all=await activeSlots(db,ids,new Date(start).toISOString(),new Date(end).toISOString());
  const byArtist=Map.groupBy(all,x=>x.artistId);
  return new Map(rows.map((row,i)=>{
    const schedule=schedules[i];
    const blocks=(byArtist.get(row.id)??[]).map(s=>({...s,expiresAt:s.expiresAt?.getTime()}));
    const result=dayAvailability(schedule,blocks,city);
    const cities=result.status==="partial" && row.showGigCity!==false ? gigCities(blocks,schedule.day,schedule.windows):[];
    const waitlistEligible=row.waitlistEnabled!==false && (result.status==="pending" ||
      (result.status==="unavailable" && blocks.some(b=>b.status==="confirmed" &&
      schedule.windows.some(w=>overlaps(b.blockedRange,w)&&w.end-Math.max(w.start,now)>=schedule.minGigMinutes*60000))));
    return [row.id,{date,...result,cities,waitlistEligible}];
  }));
}

export type DaySummary=ReturnType<typeof dayAvailability> & {date:string;cities:string[];waitlistEligible:boolean};
