import { createHash } from "node:crypto";
import { eq, and, isNull, gt, sql } from "drizzle-orm";
import { getDb } from "../db";
import {
  oauthAccessToken as tokens,
  oauthRefreshToken as refresh,
  oauthConsent,
  oauthClient,
  mcpConnections as connections,
  users,
} from "../db/schema";
import { writeAudit } from "../audit";
import { resource, mcpEnabled } from "./config";
import type { Actor } from "../artists";

export async function connectAgency(actor: Actor, clientId: string, scopes: string[]) {
  if (actor.role !== "admin" || !mcpEnabled()) throw new Error("Forbidden");
  await getDb().transaction(async (tx) => {
    const [connection] = await tx
      .insert(connections)
      .values({ clientId, userId: actor.id, scopes })
      .onConflictDoUpdate({
        target: [connections.userId, connections.clientId],
        targetWhere: sql`revoked_at is null`,
        set: { scopes },
      })
      .returning();
    await writeAudit(tx, actor, "mcp.authorized", "connection", connection.id);
  });
}
export async function revoke(actor: Actor, id: string) {
  if (actor.role !== "admin") return;
  await getDb().transaction(async (tx) => {
    const [connection] = await tx
      .update(connections)
      .set({ revokedAt: new Date() })
      .where(and(eq(connections.id, id), eq(connections.userId, actor.id), isNull(connections.revokedAt)))
      .returning();
    if (!connection) return;
    const byClient = (t: typeof tokens | typeof refresh | typeof oauthConsent) =>
      and(eq(t.clientId, connection.clientId), eq(t.userId, actor.id));
    await tx.update(tokens).set({ revoked: new Date() }).where(byClient(tokens));
    await tx.update(refresh).set({ revoked: new Date() }).where(byClient(refresh));
    await tx.delete(oauthConsent).where(byClient(oauthConsent));
    await writeAudit(tx, actor, "mcp.revoked", "connection", id);
  });
}
export async function authenticate(header: string | null) {
  const bearer = /^Bearer ([^ ]{16,4096})$/i.exec(header ?? "")?.[1];
  if (!bearer || !mcpEnabled()) return null;
  const hash = createHash("sha256").update(bearer).digest("base64url");
  const [row] = await getDb()
    .select({
      userId: users.id,
      connectionId: connections.id,
      scopes: tokens.scopes,
      approved: connections.scopes,
      resources: tokens.resources,
    })
    .from(tokens)
    .innerJoin(users, eq(users.id, tokens.userId))
    .innerJoin(oauthClient, eq(oauthClient.clientId, tokens.clientId))
    .innerJoin(connections, and(eq(connections.clientId, tokens.clientId), eq(connections.userId, users.id)))
    .where(
      and(
        eq(tokens.token, hash),
        gt(tokens.expiresAt, new Date()),
        isNull(tokens.revoked),
        isNull(connections.revokedAt),
        eq(users.role, "admin"),
        eq(users.status, "active"),
        eq(users.emailVerified, true),
        eq(oauthClient.disabled, false),
      ),
    );
  if (!row || row.resources?.length !== 1 || row.resources[0] !== resource()) return null;
  const scopes = row.scopes.filter((s) => row.approved.includes(s));
  return scopes.includes("agency:read")
    ? { userId: row.userId, connectionId: row.connectionId, scopes }
    : null;
}
export type Principal = NonNullable<Awaited<ReturnType<typeof authenticate>>>;
