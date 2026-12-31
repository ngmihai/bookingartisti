import { oauthProvider } from "@better-auth/oauth-provider";
import { mcpEnabled, resource, scopes } from "./mcp/config";
import {
  oauthClient,
  oauthAccessToken,
  oauthRefreshToken,
  oauthConsent,
  oauthResource,
  oauthClientResource,
  oauthClientAssertion,
} from "./db/schema";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins/magic-link";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { headers } from "next/headers";
import type { Locale } from "next-intl";
import { cache } from "react";
import { appOrigin } from "./config";
import { getDb } from "./db";
import { accounts, sessions, users, verifications } from "./db/schema";
import { rememberLoginRequest } from "./login-link";
import { deliverLink, linkMinutes } from "./email";

// Auth routes allow only specific OAuth endpoints. No public auth catch-all,
// registration endpoint or GET route that can consume an email link.
function buildAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Set BETTER_AUTH_SECRET.");
  return betterAuth({
    baseURL: appOrigin(),
    secret,
    logger: { disabled: true },
    advanced: { database: { generateId: "uuid" } },
    user: {
      additionalFields: {
        role: { type: ["admin", "artist"], required: true, input: false, returned: false },
        status: { type: "string", required: true, input: false, returned: false },
      },
    },
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      transaction: true,
      schema: {
        user: users,
        account: accounts,
        session: sessions,
        verification: verifications,
        oauthClient,
        oauthAccessToken,
        oauthRefreshToken,
        oauthConsent,
        oauthResource,
        oauthClientResource,
        oauthClientAssertion,
      },
    }),
    plugins: [
      magicLink({
        disableSignUp: true,
        storeToken: "hashed",
        expiresIn: linkMinutes * 60,
        async sendMagicLink({ email, token, metadata }) {
          const invite = metadata?.invite === true;
          await deliverLink(email, token, metadata?.locale === "en" ? "en" : "ro", invite);
          if (!invite) await rememberLoginRequest(token);
        },
      }),
      ...(mcpEnabled()
        ? [
            oauthProvider({
              loginPage: "/login",
              consentPage: "/dashboard/agency",
              disableJwtPlugin: true,
              scopes,
              resources: [resource()],
              accessTokenExpiresIn: 900,
              refreshTokenExpiresIn: 604800,
              grantTypes: ["authorization_code", "refresh_token"],
              storeTokens: "hashed",
              allowDynamicClientRegistration: false,
              validateRedirectUri: (uri, registered) => registered.includes(uri),
            }),
          ]
        : []),
      nextCookies(),
    ],
  });
}

let instance: ReturnType<typeof buildAuth> | undefined;
export function auth() {
  return (instance ??= buildAuth());
}

export const getActor = cache(async () => {
  const requestHeaders = await headers();
  if (!getSessionCookie(requestHeaders)) return null;
  try {
    const session = await auth().api.getSession({ headers: requestHeaders });
    if (!session) return null;
    const [actor] = await getDb()
      .select({
        id: users.id,
        role: users.role,
        themePreference: users.themePreference,
      })
      .from(users)
      .where(and(eq(users.id, session.user.id), eq(users.status, "active"), eq(users.emailVerified, true)));
    return actor ?? null;
  } catch {
    return null;
  }
});

export async function sendAccessLink(email: string, locale: Locale, invite = false) {
  const db = getDb();
  // Reserve the delivery window atomically, including across server instances.
  const [user] = await db
    .update(users)
    .set({ lastLinkSentAt: sql`now()` })
    .where(
      and(
        eq(users.email, email),
        eq(users.status, "active"),
        or(isNull(users.lastLinkSentAt), lt(users.lastLinkSentAt, sql`now() - interval '1 minute'`)),
      ),
    )
    .returning({ id: users.id });
  if (!user) return "notSent";
  try {
    await auth().api.signInMagicLink({
      headers: await headers(),
      body: { email, metadata: { invite, locale } },
    });
    return "sent";
  } catch {
    console.error("Access link delivery failed", { userId: user.id });
    await db.update(users).set({ lastLinkSentAt: null }).where(eq(users.id, user.id));
    return "deliveryFailed";
  }
}
