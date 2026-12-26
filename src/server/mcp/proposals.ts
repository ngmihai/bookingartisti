import { createHash } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { Actor } from "../artists";
import { appOrigin } from "../config";
import { getDb, type Database } from "../db";
import {
  mcpConnections as connections,
  mcpProposals as proposals,
  mcpIdempotency as keys,
  oauthClient,
  users,
  auditLog,
} from "../db/schema";
import { dispatchOutbox } from "../booking/notifications";
import { approvalDelivery } from "./delegation";
import { writesEnabled } from "./config";
import { applyChange, inspect, lookup, parseChange, writeSchemas } from "./changes";
import type { Principal } from "./access";

function hash(value: unknown) {
  const canonical = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(canonical).digest("hex");
}
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
async function lockConnection(tx: Tx, userId: string, id: string) {
  const [active] = await tx
    .select({ scopes: connections.scopes })
    .from(connections)
    .innerJoin(users, eq(users.id, connections.userId))
    .innerJoin(oauthClient, eq(oauthClient.clientId, connections.clientId))
    .where(
      and(
        eq(connections.id, id),
        eq(users.id, userId),
        eq(users.role, "admin"),
        eq(users.emailVerified, true),
        eq(users.status, "active"),
        eq(oauthClient.disabled, false),
        isNull(connections.revokedAt),
      ),
    )
    .for("update");
  if (!active?.scopes.includes("agency:propose") || !writesEnabled()) throw new Error();
}
type Proposal = typeof proposals.$inferSelect;
function receipt(p: Proposal, record: unknown) {
  return {
    proposalId: p.id,
    tool: p.tool,
    status: p.status === "pending" && p.expiresAt.getTime() <= Date.now() ? "expired" : p.status,
    expiresAt: p.expiresAt,
    reviewUrl: appOrigin() + "/dashboard/agency#proposal-" + p.id,
    receipt: record,
  };
}
async function audit(tx: Tx, p: Proposal, action: string) {
  await tx
    .insert(auditLog)
    .values({
      actorType: "ai",
      actorId: p.connectionId,
      onBehalfOf: p.userId,
      reason: p.reason,
      action,
      entityType: "proposal",
      entityId: p.id,
      proposalId: p.id,
      requestId: crypto.randomUUID(),
    });
}
export async function propose(principal: Principal, name: string, raw: unknown) {
  if (!principal.scopes.includes("agency:propose") || !writesEnabled() || !Object.hasOwn(writeSchemas, name))
    throw new Error();
  const input = writeSchemas[name].parse(raw) as { idempotency_key: string; reason: string };
  const { connectionId, userId } = principal;
  const keyHash = hash(input.idempotency_key);
  return getDb().transaction(async (tx) => {
    await lockConnection(tx, userId, connectionId);
    const [old] = await tx
      .select({ p: proposals, k: keys })
      .from(keys)
      .innerJoin(proposals, eq(proposals.id, keys.proposalId))
      .where(and(eq(keys.connectionId, connectionId), eq(keys.keyHash, keyHash)));
    if (name === "commit_booking") {
      if (!old || old.p.tool !== "propose_booking" || old.p.id !== lookup.parse(raw).proposalId)
        throw new Error();
      return receipt(old.p, old.k.receipt);
    }
    const { tool, data: payload } = parseChange(name, (raw as { change: unknown }).change);
    const reason = input.reason;
    const requestHash = hash({ tool, payload, reason });
    if (old) {
      if (old.k.requestHash !== requestHash) throw new Error();
      return receipt(old.p, old.k.receipt);
    }
    const expected = await inspect(tx, parseChange(tool, payload));
    const expiresAt = new Date(Date.now() + 15 * 60000);
    const values = { connectionId, userId, tool, payload, reason, expected, expiresAt };
    const [p] = await tx
      .insert(proposals)
      .values({ ...values, digest: hash(values) })
      .returning();
    await tx.insert(keys).values({ connectionId, keyHash, requestHash, proposalId: p.id });
    await audit(tx, p, "mcp.proposed");
    return receipt(p, null);
  });
}

export function pendingProposals(actor: Actor) {
  if (actor.role !== "admin" || !writesEnabled()) return [];
  return getDb()
    .select({ p: proposals, client: connections.clientId })
    .from(proposals)
    .innerJoin(connections, eq(connections.id, proposals.connectionId))
    .where(
      and(
        eq(proposals.userId, actor.id),
        isNull(connections.revokedAt),
        eq(proposals.status, "pending"),
        gt(proposals.expiresAt, new Date()),
      ),
    )
    .orderBy(proposals.createdAt)
    .limit(50);
}
export async function decide(actor: Actor, id: string, digest: string, approve: boolean, contacts: unknown) {
  if (actor.role !== "admin" || !writesEnabled()) throw new Error();
  const db = getDb();
  const deferred = new Set<string>();
  const result = await db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(proposals)
      .where(
        and(
          eq(proposals.id, id),
          eq(proposals.userId, actor.id),
          eq(proposals.status, "pending"),
          eq(proposals.digest, digest),
          gt(proposals.expiresAt, new Date()),
        ),
      )
      .for("update");
    if (!p) throw new Error();
    const { connectionId, userId, tool, payload, reason, expected, expiresAt } = p;
    await lockConnection(tx, actor.id, p.connectionId);
    if (hash({ connectionId, userId, tool, payload, reason, expected, expiresAt }) !== digest)
      throw new Error();
    const status = approve ? "approved" : "rejected";
    let shareUrl: string | undefined;
    let bookingId: string | undefined;
    if (approve) {
      const c = parseChange(p.tool, p.payload);
      if (hash(await inspect(tx, c)) !== hash(p.expected) || expiresAt.getTime() <= Date.now())
        throw new Error();
      await tx.execute(sql`select set_config('ba.proposal',${id},true)`);
      const outcome = await approvalDelivery.run(deferred, () => applyChange(tx, actor, c, reason, contacts));
      if (!outcome.ok) throw new Error();
      if ("shareUrl" in outcome) shareUrl = outcome.shareUrl;
      if ("bookingId" in outcome) bookingId = outcome.bookingId;
    }
    await tx.update(keys).set({ receipt: { status, bookingId } }).where(eq(keys.proposalId, id));
    await tx.update(proposals).set({ status, decidedAt: new Date() }).where(eq(proposals.id, id));
    await audit(tx, p, "mcp." + status);
    return { status, shareUrl };
  });
  // Failed delivery stays in the durable outbox. Never replay a committed operation.
  if (deferred.size) await dispatchOutbox(db, [...deferred]).catch(() => undefined);
  return result;
}
