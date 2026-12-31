import { z } from "zod";
import { emailSchema } from "./artist-schema";
import { countPhoneDigits } from "./phone";

export const conciergeSchema = z.object({
  clientName: z.string().trim().min(2).max(120),
  clientEmail: emailSchema,
  clientPhone: z
    .string()
    .trim()
    .min(7)
    .max(32)
    .refine((value) => {
      if (!/^[+0-9()\s.-]{7,32}$/.test(value)) return false;
      const digits = countPhoneDigits(value);
      return digits >= 7 && digits <= 15;
    }),
  eventDate: z
    .union([z.literal(""), z.iso.date()])
    .optional()
    .transform((value) => (value ? value : undefined)),
  location: z.string().trim().max(120).optional().transform((value) => (value ? value : undefined)),
  details: z.string().trim().min(5).max(1200),
  locale: z.enum(["ro", "en"]).default("ro"),
  website: z.string().max(200).optional(),
  turnstileToken: z.string().max(4096).optional(),
});

export type ConciergeInput = z.infer<typeof conciergeSchema>;
