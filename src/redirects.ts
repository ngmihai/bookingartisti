import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const internalPath = z.string().min(1).max(512).refine(
  (value) => value.startsWith("/") && !value.startsWith("//"),
  { message: "Redirect path must be a relative site path starting with a single /" },
);

export const redirectRuleSchema = z.object({
  source: internalPath,
  destination: internalPath,
  permanent: z.boolean().default(true),
}).refine((rule) => rule.source !== rule.destination, {
  message: "Redirect source and destination must differ",
});

export const redirectListSchema = z.array(redirectRuleSchema);

export type RedirectRule = z.infer<typeof redirectRuleSchema>;

export function loadLegacyRedirects(filePath = path.join(process.cwd(), "config", "redirects.json")): RedirectRule[] {
  const raw = readFileSync(filePath, "utf8");
  return redirectListSchema.parse(JSON.parse(raw));
}
