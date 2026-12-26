import { z } from "zod";
import { databaseTask } from "./database-task";
import { oauthClient, oauthResource, oauthClientResource, auditLog } from "../src/server/db/schema";
import { resource, scopes } from "../src/server/mcp/config";

void databaseTask("Register agency client", async (db) => {
  const name = z.enum(["ChatGPT", "Claude"]).parse(process.argv[2]);
  const redirect = new URL(z.url({ protocol: /^https$/ }).parse(process.argv[3]));
  if (redirect.hash || redirect.username || redirect.password || redirect.href.includes("*"))
    throw new Error("Invalid redirect");
  const clientId = "bookingartisti-" + name.toLowerCase();
  await db.transaction(async (tx) => {
    const [client] = await tx
      .insert(oauthClient)
      .values({
        clientId,
        name,
        disabled: false,
        skipConsent: false,
        scopes,
        redirectUris: [redirect.href],
        tokenEndpointAuthMethod: "none",
        requirePKCE: true,
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    await tx
      .insert(oauthResource)
      .values({ identifier: resource(), name: "BookingArtisti", disabled: false, allowedScopes: scopes })
      .onConflictDoNothing();
    await tx.insert(oauthClientResource).values({ clientId, resourceId: resource() });
    await tx
      .insert(auditLog)
      .values({
        actorType: "system",
        action: "mcp.register",
        entityType: "oauth_client",
        entityId: client.id,
        requestId: crypto.randomUUID(),
      });
  });
});
