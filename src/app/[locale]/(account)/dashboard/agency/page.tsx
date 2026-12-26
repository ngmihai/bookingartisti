import { notFound } from "next/navigation";
import { pendingProposals } from "@/server/mcp/proposals";
import { AgencyReview } from "@/components/agency-review";
import type { Tool } from "@/server/mcp/changes";
import { getTranslations, getFormatter } from "next-intl/server";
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
  const pending = await pendingProposals(actor);
  const format = await getFormatter();
  const local = (v: number | Date) =>
    format.dateTime(v, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Bucharest" });
  const preview = (data: unknown) =>
    JSON.stringify(data, (k, v) => (["start", "end"].includes(k) && typeof v === "number" ? local(v) : v), 2);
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
      {pending.length > 0 && <h2 className="mt-8">{t("review")}</h2>}
      {pending.map(({ p, client }) => (
        <section className="panel my-5 grid gap-4" key={p.id} id={`proposal-${p.id}`}>
          <h3 className="text-xl font-bold">{t(p.tool as Tool)}</h3>
          <p>
            {client} · {t("expires", { time: local(p.expiresAt) })}
          </p>
          <p>{p.reason}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["before", "after"] as const).map((key) => (
              <div key={key} className="min-w-0">
                <h4 className="font-bold">{t(key)}</h4>
                <pre className="my-3 whitespace-pre-wrap break-words rounded-lg bg-control p-3 text-sm">
                  {preview(key === "before" ? p.expected : p.payload)}
                </pre>
              </div>
            ))}
          </div>
          <AgencyReview id={p.id} digest={p.digest} contacts={p.tool === "propose_booking"} />
        </section>
      ))}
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
