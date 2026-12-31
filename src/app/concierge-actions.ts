"use server";

import { eq, and } from "drizzle-orm";
import { headers } from "next/headers";
import { conciergeSchema } from "@/concierge-schema";
import { dispatchOutbox, queueNotification } from "@/server/booking/notifications";
import { verifyTurnstile } from "@/server/booking/turnstile";
import { getDb } from "@/server/db";
import { auditLog, users } from "@/server/db/schema";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

export type ConciergeResult =
  | { ok: true }
  | { ok: false; code: "bot_check_failed" | "rate_limited" | "invalid_input" | "failed" };

export async function submitConciergeRequestAction(raw: unknown): Promise<ConciergeResult> {
  const parsed = conciergeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  const input = parsed.data;
  if (input.website?.trim()) return { ok: false, code: "bot_check_failed" };

  const headerStore = await headers();
  const ip = requestAddress(headerStore);
  const limit = await consumeLimit("concierge", ip, 5, 600);
  if (!limit.allowed) return { ok: false, code: "rate_limited" };

  const humanOk = await verifyTurnstile(input.turnstileToken, ip);
  if (!humanOk) return { ok: false, code: "bot_check_failed" };

  try {
    const db = getDb();
    const requestId = crypto.randomUUID();
    const outboxIds: string[] = [];

    await db.transaction(async (tx) => {
      const admins = await tx
        .select({ email: users.email, locale: users.locale })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.status, "active")));

      for (const admin of admins) {
        const subject =
          admin.locale === "en"
            ? "New agency artist recommendation request"
            : "Cerere nouă pentru recomandare de artiști";
        const heading =
          admin.locale === "en"
            ? "A visitor asked the agency for alternatives"
            : "Un vizitator a cerut alternative agenției";
        const paragraphs = [
          admin.locale === "en"
            ? `Name: ${input.clientName}\nEmail: ${input.clientEmail}\nPhone: ${input.clientPhone}`
            : `Nume: ${input.clientName}\nE-mail: ${input.clientEmail}\nTelefon: ${input.clientPhone}`,
          [
            input.eventDate ? (admin.locale === "en" ? `Date: ${input.eventDate}` : `Data: ${input.eventDate}`) : null,
            input.location ? (admin.locale === "en" ? `Location: ${input.location}` : `Locație: ${input.location}`) : null,
          ]
            .filter(Boolean)
            .join("\n") || (admin.locale === "en" ? "No date/city specified yet." : "Dată/locație nespecificată încă."),
          input.details,
        ];
        const id = await queueNotification(tx, {
          kind: "concierge_request",
          to: admin.email,
          locale: admin.locale,
          dedupeKey: `concierge:${requestId}:${admin.email}`,
          payload: { subject, heading, paragraphs },
        });
        if (id) outboxIds.push(id);
      }

      await tx.insert(auditLog).values({
        actorType: "client",
        action: "concierge.request_created",
        entityType: "concierge",
        entityId: requestId,
        after: { hasDate: Boolean(input.eventDate), hasLocation: Boolean(input.location), locale: input.locale },
        requestId,
        ip: ip === "unknown" ? null : ip,
      });
    });

    if (outboxIds.length) {
      await dispatchOutbox(db, outboxIds);
    }
    return { ok: true };
  } catch {
    return { ok: false, code: "failed" };
  }
}
