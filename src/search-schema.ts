import { decodeShortlist } from "./shortlist-url";
import { regionsIn, type Area } from "./regions";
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
export const shortlistParam = z
  .string()
  .trim()
  .max(1082)
  .refine((value) => decodeShortlist(value) !== null);

export function parseShortlistSlugs(value?: string) {
  const slugs = value && decodeShortlist(value);
  return slugs ? [...new Set(slugs.split(","))] : [];
}

function validArea({ country, county }: Area) {
  return !county || regionsIn(country ?? "RO").includes(county);
}
const areaFields = {
  country: z
    .string()
    .length(2)
    .refine((code) => regionsIn(code).length > 0)
    .optional(),
  county: z.string().min(1).max(120).optional(),
};
export const areaSchema = z.object(areaFields).refine(validArea);
export const searchFields = z.object({
  ...areaFields,
  locale: z.enum(["ro", "en"]).default("ro"),
  q: z.string().trim().min(1).max(100).optional(),
  genre: filterKey.optional(),
  city: destination.optional(),
  date: searchDate.optional(),
  shortlist: shortlistParam.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12),
});
export const searchSchema = searchFields
  .refine(validArea)
  .refine(({ city, county, country }) => !city || (!county && !country));
export type Filters = z.output<typeof searchSchema>;
export function cleanQuery(query: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(query).filter(([, v]) => typeof v !== "string" || v.trim()));
}
export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}
