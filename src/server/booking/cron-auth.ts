import { timingSafeEqual } from "node:crypto";

export function verifyCronSecret(authorizationHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !authorizationHeader) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authorizationHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
