import { Temporal } from "@js-temporal/polyfill";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { artistScope, type Actor } from "../artists";
import type { Database } from "../db";
import {
  artists, artistSettings, availabilityRules, bookings, bookingSlots, dateOverrideIntervals,
  dateOverrides, globalSettings, holds,
} from "../db/schema";
import { dayAvailability, resolveSchedule } from "./availability";
import { eventDateSchema, localDateAt } from "./event-day";

type Reader = Pick<Database, "select">;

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
function bounds(column: typeof bookingSlots.eventRange | typeof bookingSlots.blockedRange) {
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
  const slots = schedule.windows.length ? await db.select({
    status: bookingSlots.status, city: bookings.locationCity, expiresAt: holds.expiresAt,
    blockedRange: bounds(bookingSlots.blockedRange), eventRange: bounds(bookingSlots.eventRange),
  }).from(bookingSlots)
    .innerJoin(bookings, eq(bookings.id, bookingSlots.bookingId))
    .leftJoin(holds, and(eq(holds.bookingId, bookingSlots.bookingId), isNull(holds.releasedAt)))
    .where(and(
      eq(bookingSlots.artistId, artistId),
      inArray(bookingSlots.status, ["inquiry", "held", "contract_signed", "confirmed"]),
      or(eq(bookingSlots.status, "confirmed"), isNotNull(holds.id)),
      sql`${bookingSlots.blockedRange} && tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)')`,
    )) : [];
  const blocks = slots.map((slot) => ({ ...slot, expiresAt: slot.expiresAt?.getTime() }));
  return { ...dayAvailability(schedule, blocks, city), minGigMinutes, slotStepMinutes };
}
