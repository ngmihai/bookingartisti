import { render } from "@react-email/render";
import { createTranslator, type Locale } from "next-intl";
import en from "../../messages/en.json";
import ro from "../../messages/ro.json";
import { getPathname } from "../i18n/navigation";
import { appOrigin } from "./config";
import { deliverEmail } from "./mail-transport";

export const linkMinutes = 15;
export { deliverEmail, type EmailAttachment } from "./mail-transport";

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
  await deliverEmail({ to: email, subject, html, text });
}
