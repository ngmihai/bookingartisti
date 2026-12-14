/**
 * Build a 2–4 letter acronym from an artist's display name for fallback avatars.
 */
export function artistInitials(displayName: string): string {
  const words = displayName
    .trim()
    .split(/[\s-]+/)
    .map((part) => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

  if (words.length === 0) {
    return (Array.from(displayName.trim())[0] ?? "?").toLocaleUpperCase("ro");
  }
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join("").toLocaleUpperCase("ro");
  }
  return words
    .slice(0, 4)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toLocaleUpperCase("ro");
}
