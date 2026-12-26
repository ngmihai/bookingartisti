import { z } from "zod";
import { localDateAt } from "./server/booking/event-day";

export function dateLimits(now = Date.now()) {
  const today = localDateAt(now);
  return { min: today.toString(), max: today.add({ years: 1 }).toString() };
}
export const searchDate = z.iso.date().refine((value) => {
  const { min, max } = dateLimits();
  return value >= min && value <= max;
});
export const destination = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[\p{L}][\p{L}\p{M} .'-]*$/u);
export const filterKey = z.string().regex(/^[a-z0-9_-]{1,60}$/);
export const searchSchema = z.object({
  locale: z.enum(["ro", "en"]).default("ro"),
  q: z.string().trim().min(1).max(100).optional(),
  genre: filterKey.optional(),
  city: destination.optional(),
  date: searchDate.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12),
});
export type Filters = z.output<typeof searchSchema>;
export function cleanQuery(query: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(query).filter(([, v]) => typeof v !== "string" || v.trim()));
}
export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}
