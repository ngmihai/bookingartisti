import type { Actor } from "./artists";
import type { Database } from "./db";
import { auditLog } from "./db/schema";

export async function writeAudit(tx: Pick<Database, "insert">, actor: Actor, action: string,
  entityType: string, entityId: string, after?: Record<string, boolean | number>) {
  await tx.insert(auditLog).values({
    actorType: actor.role, actorId: actor.id, action, entityType, entityId,
    after, requestId: crypto.randomUUID(),
  });
}
