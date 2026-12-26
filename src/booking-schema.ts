import { z } from "zod";
import { emailSchema } from "./artist-schema";
import { countPhoneDigits } from "./phone";

export const slotInputSchema = z.object({
  eventDate: z.iso.date(),
  start: z.number().int(),
  end: z.number().int(),
}).refine((slot) => slot.end > slot.start, { message: "Slot end must be after start" });

export type SlotInput = z.infer<typeof slotInputSchema>;

export const inquirySchema = z.object({
  artistSlug: z.string().trim().min(1).max(80),
  slots: z.array(slotInputSchema).min(1).max(10),
  clientName: z.string().trim().min(2).max(120),
  clientEmail: emailSchema,
  clientPhone: z.string().trim().min(7).max(32).regex(/^[+0-9()\s.-]+$/)
    .refine((value) => {
      const digits = countPhoneDigits(value);
      return digits >= 7 && digits <= 15;
    }, { message: "Phone number must contain 7 to 15 digits" }),
  eventTypeId: z.uuid(),
  locationCity: z.string().trim().min(2).max(120),
  locationVenue: z.string().trim().max(200).default(""),
  message: z.string().trim().max(2000).default(""),
  locale: z.enum(["ro", "en"]),
  turnstileToken: z.string().trim().max(4096).optional(),
  website: z.string().max(200).optional(),
});

export type InquiryInput = z.infer<typeof inquirySchema>;

export const currencySchema = z.enum(["RON", "EUR"]);

export const confirmInquirySchema = z.object({
  slots: z.array(slotInputSchema).min(1).max(10).optional(),
  feeMinor: z.int32().nonnegative().nullable().optional(),
  avansAmountMinor: z.int32().nonnegative().nullable().optional(),
  currency: currencySchema.nullable().optional(),
});

export type ConfirmInquiryInput = z.infer<typeof confirmInquirySchema>;

export const declineInquirySchema = z.object({
  reason: z.string().trim().max(500).default(""),
});

export const cancelBookingSchema = z.object({
  reason: z.string().trim().max(500).default(""),
});

export const extendHoldSchema = z.object({
  extraHours: z.int32().min(1).max(168),
  reason: z.string().trim().min(3).max(500),
});

export const markAvansPaidSchema = z.object({
  amountMinor: z.int32().nonnegative().nullable().optional(),
  currency: currencySchema.nullable().optional(),
  providerRef: z.string().trim().max(120).default(""),
});

export const waitlistJoinSchema = z.object({
  locationCity: z.string().trim().min(2).max(120).optional(),
  artistSlug: z.string().trim().min(1).max(80),
  slot: slotInputSchema,
  clientName: z.string().trim().min(2).max(120),
  clientEmail: emailSchema,
  clientPhone: z.string().trim().min(7).max(32).regex(/^[+0-9()\s.-]+$/)
    .refine((value) => {
      const digits = countPhoneDigits(value);
      return digits >= 7 && digits <= 15;
    }, { message: "Phone number must contain 7 to 15 digits" }),
  locale: z.enum(["ro", "en"]),
  turnstileToken: z.string().trim().max(4096).optional(),
  website: z.string().max(200).optional(),
});

export type WaitlistJoinInput = z.infer<typeof waitlistJoinSchema>;

export const waitlistClaimSchema = z.object({
  eventTypeId: z.uuid(),
  locationCity: z.string().trim().min(2).max(120),
  locationVenue: z.string().trim().max(200).default(""),
  message: z.string().trim().max(2000).default(""),
});

export type WaitlistClaimInput = z.infer<typeof waitlistClaimSchema>;

export const waitlistOverrideSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const clientLookupSchema = z.object({
  email: emailSchema,
});

export const contractFieldSpecSchema = z.object({
  key: z.string().min(1).max(64).regex(/^[a-z0-9_]+$/),
  type: z.enum(["text", "email", "tel", "date", "textarea"]),
  labels: z.object({ ro: z.string().min(1), en: z.string().min(1) }),
  required: z.boolean(),
  enabled: z.boolean(),
  sensitivity: z.enum(["normal", "sensitive"]),
  placeholder: z.string().min(1).max(64),
  maxLength: z.int32().positive().max(2000).default(250),
  pattern: z.string().min(1).max(200).optional(),
});

export type ContractFieldSpec = z.infer<typeof contractFieldSpecSchema>;

export function parseFieldSchema(raw: unknown): ContractFieldSpec[] {
  return z.array(contractFieldSpecSchema).parse(raw);
}

export function buildContractFormSchema(specs: readonly ContractFieldSpec[]) {
  const shape: Record<string, z.ZodType<string>> = {};
  for (const field of specs) {
    if (!field.enabled) continue;
    let rule: z.ZodType<string> = z.string().trim().max(field.maxLength);
    if (field.type === "email") {
      rule = field.required
        ? emailSchema
        : z.string().trim().max(field.maxLength).refine(
          (val) => val === "" || emailSchema.safeParse(val).success,
          { message: "Invalid email" },
        );
    } else if (field.type === "date") {
      rule = z.string().trim().refine(
        (val) => (val === "" ? !field.required : z.iso.date().safeParse(val).success),
        { message: "Invalid date" },
      );
    } else {
      const pattern = field.pattern ? new RegExp(field.pattern) : null;
      rule = z.string().trim().max(field.maxLength).refine(
        (val) => {
          if (!val) return !field.required;
          return pattern ? pattern.test(val) : true;
        },
        { message: "Invalid value" },
      );
    }
    shape[field.key] = rule;
  }

  return z.object({
    fields: z.object(shape),
    acceptTerms: z.literal(true),
    confirmAccuracy: z.literal(true),
    confirmPrivacy: z.literal(true),
  });
}
