import { z } from "zod";
import { countPhoneDigits } from "./phone";

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
const displayName = z.string().trim().min(1).max(100);

export const inviteSchema = z.object({
  email: emailSchema,
  displayName,
  slug: z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  locale: z.enum(["ro", "en"]),
});

export const linkKinds = [
  "instagram",
  "tiktok",
  "facebook",
  "threads",
  "x",
  "youtube",
  "spotify",
  "apple_music",
  "soundcloud",
  "website",
] as const;

export const maxCustomLinks = 12;

const webLink = z.string().trim().max(2048).pipe(z.union([z.literal(""), z.httpUrl()])).default("");

export const customLinkSchema = z.object({
  label: z.string().trim().min(1).max(40),
  url: z.string().trim().max(2048).pipe(z.httpUrl()),
});

export function extractCustomLinks(form: FormData): { label: string; url: string }[] {
  const labels = form.getAll("customLinkLabel").map((value) => String(value).trim());
  const urls = form.getAll("customLinkUrl").map((value) => String(value).trim());
  const count = Math.max(labels.length, urls.length);
  const rows: { label: string; url: string }[] = [];
  for (let i = 0; i < count; i += 1) {
    const label = labels[i] ?? "";
    const url = urls[i] ?? "";
    // Ignore completely empty rows; keep half-filled rows so Zod rejects them cleanly.
    if (!label && !url) continue;
    rows.push({ label, url });
  }
  return rows;
}

const bio = z.string().trim().max(5000).default("");
export const maxPhotoBytes = 4 * 1024 * 1024;
export const photoTypes = ["image/jpeg", "image/webp", "image/png"];
export const maxPreviewBytes = 4 * 1024 * 1024;
export const previewAccept = "audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm,video/mp4,video/webm,.mp3,.m4a,.wav,.ogg,.webm,.mp4";
export const inquiryHourOptions = [12, 24, 48, 72, 120, 168];
export const minGigMinuteOptions = [30, 60, 90, 120, 150, 180, 240, 300, 360, 480] as const;

const optionalMinGigMinutes = z.union([
  z.literal(""),
  z.null(),
  z.coerce.number().int().min(30).max(720).refine((value) => value % 30 === 0),
]).optional().transform((value) => (value === undefined || value === "" || value === null ? null : value));

export const artistTypes = ["dj","live_band","cover_band","solo_vocalist","instrumentalist","ensemble"] as const;
export const profileSchema = z.object({
  artistType: z.union([z.enum(artistTypes),z.literal("")]).default(""),
  featuredRank: z.union([z.literal(""),z.coerce.number().int().positive().max(9999)]).optional(),
  taglineRo: z.string().trim().max(180).default(""),
  taglineEn: z.string().trim().max(180).default(""),
  eventTypes: z.array(z.uuid()).max(32).default([]).transform(ids=>[...new Set(ids)]),
  displayName,
  baseCity: z.string().trim().max(120).default(""),
  whatsappPhone: z.string().trim().max(32)
    .refine((value) => {
      if (value === "") return true;
      if (!/^[+0-9()\s.-]{7,32}$/.test(value)) return false;
      const digits = countPhoneDigits(value);
      return digits >= 7 && digits <= 15;
    })
    .default(""),
  bioRo: bio,
  bioEn: bio,
  altText: z.string().trim().max(250).default(""),
  genres: z.array(z.uuid()).max(32).default([]).transform((ids) => [...new Set(ids)]),
  instagram: webLink,
  tiktok: webLink,
  facebook: webLink,
  threads: webLink,
  x: webLink,
  youtube: webLink,
  spotify: webLink,
  apple_music: webLink,
  soundcloud: webLink,
  website: webLink,
  customLinks: z.array(customLinkSchema).max(maxCustomLinks).default([]),
  showGigCity: z.enum(["0", "1"]).default("1").transform((value) => value === "1"),
  minGigMinutes: optionalMinGigMinutes,
  // An empty selection restores inheritance. Missing fields leave the setting untouched.
  inquiryHours: z.union([
    z.literal("").transform(() => null),
    z.null(),
    z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.int().min(1).max(168)),
  ]).optional(),
  notifyEmail: z.enum(["0", "1"]).default("1").transform((value) => value === "1"),
  notifyWhatsapp: z.enum(["0", "1"]).default("1").transform((value) => value === "1"),
  waitlistEnabled: z.enum(["0", "1"]).default("1").transform((value) => value === "1"),
});

export type ProfileInput = z.infer<typeof profileSchema>;
export type InviteInput = z.infer<typeof inviteSchema>;
export type CustomLinkInput = z.infer<typeof customLinkSchema>;
