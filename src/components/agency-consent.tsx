"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
export function AgencyConsent() {
  const t = useTranslations("Agency");
  const [status, setStatus] = useState("idle");
  async function consent(accept: boolean) {
    setStatus("pending");
    try {
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: location.search.slice(1) }),
      });
      const data = await response.json();
      if (!response.ok || !data.redirect || !data.url) throw new Error();
      location.assign(data.url);
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="my-4 flex flex-wrap gap-3">
      <button className="primary" disabled={status === "pending"} onClick={() => consent(true)}>
        {t("allow")}
      </button>
      <button className="secondary" disabled={status === "pending"} onClick={() => consent(false)}>
        {t("deny")}
      </button>
      {status === "failed" && <p role="alert">{t("failed")}</p>}
    </div>
  );
}
