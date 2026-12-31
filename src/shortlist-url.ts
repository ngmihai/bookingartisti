// Public, reversible URL encoding for ASCII artist slugs. Keep previously
// shared comma-separated links readable. This is not an access token.
const prefix = "v1.";
const slugs = /^[a-z0-9-]{1,80}(?:,[a-z0-9-]{1,80}){0,9}$/;

export function encodeShortlist(value: string) {
  return prefix + btoa(value).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodeShortlist(value: string) {
  if (slugs.test(value)) return value;
  if (!value.startsWith(prefix) || value.length > 1082) return null;
  try {
    const raw = atob(value.slice(prefix.length).replaceAll("-", "+").replaceAll("_", "/"));
    return slugs.test(raw) && encodeShortlist(raw) === value ? raw : null;
  } catch {
    return null;
  }
}
