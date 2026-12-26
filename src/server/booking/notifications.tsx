import {approvalDelivery} from "../mcp/delegation";
import { render } from "@react-email/render";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Locale } from "next-intl";
import type { Database } from "../db";
import { notificationOutbox } from "../db/schema";
import { deliverEmail, type EmailAttachment } from "../mail-transport";
import { deliveryToken } from "./crypto";
import { readContractPdf } from "./storage";

type TxWriter = Pick<Database, "insert" | "select" | "update">;

type StoredLink = { label: string; url: string; nonce?: string };
export function resolveDeliveryLink(link: Pick<StoredLink,"url"|"nonce">) {
  return link.nonce ? link.url.replace("MAIL_TOKEN", deliveryToken(link.nonce).raw) : link.url;
}

export type OutboxPayload = {
  subject: string;
  heading: string;
  paragraphs: string[];
  links?: StoredLink[];
  pdfKey?: string;
  pdfFilename?: string;
};

export async function queueNotification(
  tx: TxWriter,
  input: { kind: string; to: string; locale: Locale; dedupeKey: string; payload: OutboxPayload },
) {
  const [row] = await tx.insert(notificationOutbox).values({
    kind: input.kind,
    to: input.to,
    locale: input.locale,
    payload: input.payload,
    dedupeKey: input.dedupeKey,
    status: "pending",
    attempts: 0,
  }).onConflictDoNothing().returning({ id: notificationOutbox.id });
  return row?.id ?? null;
}

async function renderOutboxHtml(locale: Locale, payload: OutboxPayload) {
  return render(
    <html lang={locale}>
      <body style={{ background: "#ffffff", color: "#1b1b19", fontFamily: "Arial, sans-serif", padding: "32px", margin: 0 }}>
        <div style={{ maxWidth: "560px", margin: "0 auto" }}>
          <div style={{ height: "4px", background: "#fa5023", marginBottom: "20px" }} />
          <h1 style={{ fontSize: "22px", lineHeight: 1.25, margin: "0 0 16px" }}>{payload.heading}</h1>
          {payload.paragraphs.map((paragraph, index) => (
            <p key={index} style={{ fontSize: "15px", lineHeight: 1.55, margin: "0 0 12px", whiteSpace: "pre-line" }}>
              {paragraph}
            </p>
          ))}
          {payload.links && payload.links.length > 0 && (
            <div style={{ marginTop: "20px" }}>
              {payload.links.map((link, index) => (
                <p key={index} style={{ margin: "0 0 10px" }}>
                  <a href={link.url} style={{ color: "#b52f0a", fontWeight: 700, textDecoration: "underline" }}>
                    {link.label}
                  </a>
                </p>
              ))}
            </div>
          )}
          <p style={{ marginTop: "24px", paddingTop: "12px", borderTop: "1px solid #d9d8d0", fontSize: "12px", color: "#5d5d57" }}>
            BookingArtisti.com
          </p>
        </div>
      </body>
    </html>,
  );
}

function renderOutboxText(payload: OutboxPayload) {
  const parts = [payload.heading, ...payload.paragraphs];
  if (payload.links?.length) {
    parts.push(payload.links.map((link) => `${link.label}: ${link.url}`).join("\n"));
  }
  return parts.join("\n\n");
}

export function dueOutbox() {
  return sql`attempts < 5 AND created_at > now() - interval '23 hours' AND
    ((status IN ('pending','failed') AND available_at <= now()) OR (status = 'sending' AND lease_until < now()))`;
}

export async function dispatchOutbox(db: TxWriter, ids: readonly string[]) {
  const deferred=approvalDelivery.getStore();
  if(deferred){for(const id of ids)deferred.add(id);return {sent:0,failed:0};}
  if (!ids.length) return { sent: 0, failed: 0 };
  const claimId = crypto.randomUUID();
  const rows = await db.update(notificationOutbox).set({
    claimId, claimedAt: sql`now()`, leaseUntil: sql`now() + interval '5 minutes'`, status: "sending",
    attempts: sql`${notificationOutbox.attempts} + 1`,
  }).where(and(inArray(notificationOutbox.id, [...ids]), dueOutbox())).returning();
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const owned = and(eq(notificationOutbox.id, row.id), eq(notificationOutbox.claimId, claimId));
    try {
      const stored = row.payload as OutboxPayload;
      const payload = {...stored, links: stored.links?.map(link => ({label:link.label,url:resolveDeliveryLink(link)}))};
      const attachments: EmailAttachment[] = [];
      if (payload.pdfKey && payload.pdfFilename) {
        const buffer = await readContractPdf(payload.pdfKey);
        if (!buffer) throw new Error("Attachment missing");
        attachments.push({ filename: payload.pdfFilename, contentType: "application/pdf", content: buffer });
      }
      const html = await renderOutboxHtml(row.locale, payload);
      const text = renderOutboxText(payload);
      await deliverEmail({ idempotencyKey: row.id, to: row.to, subject: payload.subject, html, text, attachments });
      await db.update(notificationOutbox).set({
        status: "sent", sentAt: new Date(), claimId: null, leaseUntil: null, failureCategory: null,
      }).where(owned);
      sent += 1;
    } catch {
      console.error("Notification delivery failed", { outboxId: row.id, kind: row.kind });
      await db.update(notificationOutbox).set({
        status: "failed", claimId: null, leaseUntil: null, failureCategory: "delivery",
        availableAt: sql`now() + interval '1 minute' * power(2, attempts)`,
      }).where(owned);
      failed += 1;
    }
  }
  return { sent, failed };
}
