import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { mcpConnections, oauthClient } from "@/server/db/schema";
import { mcpEnabled } from "@/server/mcp/config";
import { revoke } from "@/server/mcp/access";
import { AgencyConsent } from "@/components/agency-consent";

async function disconnect(form: FormData) {
  "use server";
  const actor = await getActor();
  if (actor?.role !== "admin" || !mcpEnabled()) return;
  await revoke(actor, String(form.get("id")));
  revalidatePath("/[locale]/dashboard/agency", "page");
}
export default async function Agency({ searchParams }: PageProps<"/[locale]/dashboard/agency">) {
  const actor = await getActor();
  if (actor?.role !== "admin" || !mcpEnabled()) notFound();
  const t = await getTranslations("Agency");
  const query = await searchParams;
  const db = getDb();
  const [client] =
    typeof query.client_id === "string"
      ? await db
          .select({ name: oauthClient.name })
          .from(oauthClient)
          .where(eq(oauthClient.clientId, query.client_id))
      : [];
  const connections = await db
    .select()
    .from(mcpConnections)
    .where(and(eq(mcpConnections.userId, actor.id), isNull(mcpConnections.revokedAt)));
  return (
    <>
      <h1>{t("title")}</h1>
      {client && query.sig && (
        <section className="panel my-6">
          <h2>{t("consent", { client: client.name ?? "" })}</h2>
          {String(query.scope).includes("agency:propose") && <p>{t("proposals")}</p>}
          <AgencyConsent />
        </section>
      )}
      {connections.map((c) => (
        <form
          key={c.id}
          action={disconnect}
          className="flex flex-wrap items-center justify-between gap-4 py-4"
        >
          <strong>{c.clientId}</strong>
          <button name="id" value={c.id} className="secondary">
            {t("revoke")}
          </button>
        </form>
      ))}
    </>
  );
}
