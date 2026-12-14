import { normalizePhoneForMatch } from "../../phone";

export { normalizePhoneForMatch };

export type IdentityKey = {
  canonicalEmail?: string;
  normalizedPhone?: string;
};

/**
 * Canonicalizes an email address for duplicate / own-booking matching while
 * preserving exact delivery addresses separately on the record.
 */
export function normalizeEmailForMatch(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0) return normalized;

  let local = normalized.slice(0, atIndex);
  let domain = normalized.slice(atIndex + 1);

  const plusIndex = local.indexOf("+");
  if (plusIndex !== -1) {
    local = local.slice(0, plusIndex);
  }

  if (domain === "googlemail.com") {
    domain = "gmail.com";
  }
  if (domain === "gmail.com") {
    local = local.replace(/\./g, "");
  }

  return `${local}@${domain}`;
}
