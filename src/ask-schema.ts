import { z } from "zod";
import { searchFields, filterKey, searchDate, destination } from "./search-schema";

export const intentSchema = searchFields
  .pick({ q: true, city: true, date: true, genre: true })
  .extend({ eventType: filterKey.optional() })
  .strict();
export type Intent = z.infer<typeof intentSchema>;
export const askSchema = z
  .strictObject({
    locale: z.enum(["ro", "en"]),
    message: z.string().trim().max(600),
    previous: intentSchema.optional(),
    date: searchDate.optional(),
    city: destination.optional(),
    turnstileToken: z.string().max(4096).optional(),
  })
  .refine((v) => v.message || v.date || v.city);
