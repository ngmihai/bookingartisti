import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { appOrigin } from "./config";
import { getDb } from "./db";
import { users, verifications } from "./db/schema";
import { linkMinutes } from "./email";

// Never store the email, the bearer token or a reusable login credential in this cookie.
function browserTag(token: string) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update("bookingartisti:login-browser:").update(token).digest("base64url");
}

async function browserRequests() {
  const jar = await cookies();
  const secure = appOrigin().startsWith("https:");
  const name = secure ? "__Host-ba_login" : "ba_login";
  const tags = (jar.get(name)?.value ?? "").split(".").filter(tag => /^[\w-]{43}$/.test(tag));
  return {
    tags,
    save(next: string[]) {
      jar.set(name, next.join("."), {
        httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: next.length ? linkMinutes * 60 : 0,
      });
    },
  };
}

export async function rememberLoginRequest(token?: string) {
  const { tags, save } = await browserRequests();
  // A throttled or unknown address must produce the same cookie shape as a delivery.
  // Keep recent requests so that a second submission doesn't invalidate a link in transit.
  save([token ? browserTag(token) : randomBytes(32).toString("base64url"), ...tags.slice(0, 7)]);
}

export async function forgetLoginRequest(token: string) {
  const { tags, save } = await browserRequests();
  const tag = browserTag(token);
  if (tags.includes(tag)) save(tags.filter(item => item !== tag));
}

const record = z.object({ type: z.literal("magic-link"), email: z.email() });

// Read only. Better Auth's magicLinkVerify remains the sole atomic consumer.
// Match the installed magic-link plugin's hashed identifier and record format.
export async function inspectLoginLink(token: string) {
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(token)) return null;
  const hash = createHash("sha256").update(token).digest("base64url");
  const db = getDb();
  const [pending] = await db.select({ value: verifications.value }).from(verifications)
    .where(and(eq(verifications.identifier, "magic-link:" + hash), gt(verifications.expiresAt, new Date())));
  if (!pending) return null;
  const parsed = record.safeParse(JSON.parse(pending.value));
  if (!parsed.success) return null;
  const { email } = parsed.data;
  const [account] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.email, email), eq(users.status, "active")));
  if (!account) return null;
  const { tags } = await browserRequests();
  return {
    accountId: account.id,
    sameBrowser: tags.includes(browserTag(token)),
    maskedEmail: email[0] + "•••" + email.slice(email.lastIndexOf("@")),
  };
}
