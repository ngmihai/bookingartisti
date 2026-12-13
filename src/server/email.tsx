import { render } from "@react-email/render";
import { createTranslator, type Locale } from "next-intl";
import { Resend } from "resend";
import en from "../../messages/en.json";
import ro from "../../messages/ro.json";
import { getPathname } from "../i18n/navigation";
import { appOrigin, isLoopback, localDemo } from "./config";

export const linkMinutes = 15;

export async function deliverLink(email: string, token: string, locale: Locale, invite: boolean) {
  const t = createTranslator({ locale, messages: locale === "en" ? en : ro, namespace: "Mail" });
  const url = new URL(getPathname({ locale, href: "/verify" }), appOrigin());
  // The fragment stays in the browser. Only the confirmation button submits it.
  url.hash = token;
  const subject = t(invite ? "inviteSubject" : "loginSubject");
  const intro = t(invite ? "invite" : "login");
  const expiry = t("expiry", { minutes: linkMinutes });
  const text = [intro, url.href, expiry].join("\n\n");
  const html = await render(
    <html lang={locale}>
      <body style={{ background: "#fff", color: "#191919", fontFamily: "sans-serif", padding: "32px" }}>
        <h1 style={{ fontSize: "24px" }}>{subject}</h1>
        <p>{intro}</p>
        <a href={url.href} style={{ color: "#b52f0a", fontWeight: 700 }}>{t("continue")}</a>
        <p>{expiry}</p>
      </body>
    </html>,
  );

  const from = process.env.EMAIL_FROM;
  if (!from) throw new Error("Email sender not configured.");
  if (localDemo()) {
    const inbox = new URL("/api/v1/send", process.env.MAILPIT_URL);
    if (!isLoopback(inbox)) throw new Error("Local inbox required.");
    const result = await fetch(inbox, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
      body: JSON.stringify({ From: { Email: from }, To: [{ Email: email }], Subject: subject, HTML: html, Text: text }),
    });
    if (!result.ok) throw new Error("Local delivery failed.");
    return;
  }

  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from, to: email, subject, html, text });
  if (error) throw new Error("Delivery failed.");
}
