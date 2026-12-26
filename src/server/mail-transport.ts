import { Resend } from "resend";
import { isLoopback, localDemo } from "./config";

export type EmailAttachment = {
  filename: string;
  contentType: string;
  content: Buffer;
};

export async function deliverEmail({
  to, subject, html, text, attachments = [], idempotencyKey,
}: {
  idempotencyKey?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: readonly EmailAttachment[];
}) {
  const from = process.env.EMAIL_FROM;
  if (!from) throw new Error("Email sender not configured.");
  if (localDemo()) {
    if (!process.env.MAILPIT_URL) throw new Error("Local inbox URL not configured.");
    const inbox = new URL("/api/v1/send", process.env.MAILPIT_URL);
    if (!isLoopback(inbox)) throw new Error("Local inbox required.");
    const result = await fetch(inbox, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      body: JSON.stringify({
        From: { Email: from },
        To: [{ Email: to }],
        Subject: subject,
        HTML: html,
        Text: text,
        ...(attachments.length ? {
          Attachments: attachments.map((item) => ({
            Filename: item.filename,
            ContentType: item.contentType,
            Content: item.content.toString("base64"),
          })),
        } : {}),
      }),
    });
    if (!result.ok) throw new Error("Local delivery failed.");
    return;
  }

  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from,
    to,
    subject,
    html,
    text,
    ...(attachments.length ? {
      attachments: attachments.map((item) => ({
        filename: item.filename,
        content: item.content,
      })),
    } : {}),
  }, { idempotencyKey });
  if (error) throw new Error("Delivery failed.");
}
