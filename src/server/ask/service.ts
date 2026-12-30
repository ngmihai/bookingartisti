import { sql } from "drizzle-orm";
import type { z } from "zod";
import { intentSchema, type askSchema } from "../../ask-schema";
import { fold, dateLimits } from "../../search-schema";
import { artistTypes } from "../../artist-schema";
import { listGenresAndEventTypes, searchArtists } from "../artist-search";
import { askDailyUsage, artists, artistSearchDocuments } from "../db/schema";
import { normalizeCity } from "../booking/cities";
import type { Database } from "../db";
import { musicWords, provider, type IntentProvider } from "./provider";
import cities from "../../../config/romanian-cities.json";

async function reserve(db: Database, day: string) {
  const cents = Number(process.env.ASK_MAX_CALL_CENTS ?? 5),
    budget = Number(process.env.ASK_DAILY_CENTS ?? 500);
  if (![cents, budget].every((n) => Number.isSafeInteger(n) && n > 0) || cents > budget) return false;
  const [row] = await db
    .insert(askDailyUsage)
    .values({ day, calls: 1, reservedCents: cents })
    .onConflictDoUpdate({
      target: askDailyUsage.day,
      set: {
        calls: sql`${askDailyUsage.calls}+1`,
        reservedCents: sql`${askDailyUsage.reservedCents}+${cents}`,
      },
      setWhere: sql`${askDailyUsage.reservedCents}+${cents}<=${budget}`,
    })
    .returning();
  return !!row;
}

export async function ask(
  db: Database,
  input: z.infer<typeof askSchema>,
  adapter: IntentProvider = provider(),
) {
  const { message, locale, previous } = input;
  const { genres, eventTypes } = await listGenresAndEventTypes(db, locale);
  const keys = genres.map((g) => g.key),
    events = eventTypes.map((e) => e.key);
  const vocabulary = { genres: keys, events, today: dateLimits().min };
  const text = musicWords(
    message,
    genres.flatMap((g) => [g.label, g.key]),
  );
  const intent = { ...previous };
  if (message) {
    if (/@|(?:\d[ ()+.\-]*){9,}|https?:|<|>|\b(?:cnp|ignore|system|prompt|password)\b/i.test(message))
      throw new Error("Privacy");
    const [match] = await db
      .select({ name: artists.displayName })
      .from(artists)
      .innerJoin(artistSearchDocuments, sql`${artistSearchDocuments.artistId}=${artists.id}`)
      .where(
        sql`${artists.isPublic} and ${artistSearchDocuments.locale}=${locale} and position(${artistSearchDocuments.normalizedName} in ${fold(message)})>0`,
      )
      .orderBy(sql`length(${artists.displayName}) desc`)
      .limit(1);
    if (match) intent.q = match.name;
    if (!match && !text) throw new Error("No recognized music terms");
    if (text) {
      if (!(await reserve(db, vocabulary.today))) throw new Error("Budget");
      const result = await adapter.extract(text, vocabulary);
      if (result.genre && [...keys, ...artistTypes.map((t) => "type-" + t)].includes(result.genre))
        intent.genre = result.genre;
      if (result.eventType && events.includes(result.eventType)) intent.eventType = result.eventType;
      if (result.city) {
        const city = cities.find((c) => normalizeCity(c) === normalizeCity(result.city!));
        if (
          city &&
          [city, city.split("-")[0], city === "București" ? "Bucharest" : city].some((c) =>
            text.includes(fold(c).replaceAll("-", " ")),
          )
        )
          intent.city = city;
      }
      const explicit = text.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      if (explicit) intent.date = explicit;
      else if (
        result.date &&
        /\d|maine|azi|tomorrow|today|weekend|saturday|sunday|sambata|duminica/.test(text)
      )
        intent.date = result.date;
    }
  }
  if (input.city) intent.city = input.city;
  if (input.date) intent.date = input.date;
  const filters = intentSchema.parse(intent);
  const result = await searchArtists(db, { ...filters, locale, limit: 3 }, { eventType: filters.eventType });
  return {
    filters,
    items: result.items,
    reply: !result.total ? "empty" : !result.hasOpen ? "closed" : filters.date ? "dated" : "matches",
  } as const;
}
