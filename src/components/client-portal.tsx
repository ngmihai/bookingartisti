"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import {
  loadClientPortalAction,
  openContractFromPortalAction,
  requestClientPortalAction,
  withdrawWaitlistFromPortalAction,
} from "@/app/booking-actions";
import { noPasswordManager } from "@/form-attrs";
import { Link } from "@/i18n/navigation";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import { clearRecentShares, readRecentShares, type RecentShareItem } from "./recent-shares";

type PortalData = NonNullable<Awaited<ReturnType<typeof loadClientPortalAction>>>;

export function ClientPortal() {
  const t = useTranslations("MyBookings");
  const tb = useTranslations("Booking");
  const tw = useTranslations("Waitlist");
  const locale = useLocale() as "ro" | "en";

  const [token, setToken] = useState<string>("");
  const [portalState, setPortalState] = useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "expired" }
    | { kind: "loaded"; data: PortalData }
  >({ kind: "idle" });

  const [emailStatus, setEmailStatus] = useState<"sent" | "invalid" | "failed" | null>(null);
  const [sending, startSend] = useTransition();
  const [recent, setRecent] = useState<RecentShareItem[]>([]);
  const [openingBookingId, setOpeningBookingId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      const localItems = readRecentShares();
      if (active) setRecent(localItems);

      const raw = window.location.hash.replace(/^#/, "").trim();
      if (!raw) return;
      if (active) {
        setToken(raw);
        setPortalState({ kind: "loading" });
      }
      const loaded = await loadClientPortalAction(raw);
      if (!active) return;
      if (!loaded) {
        setPortalState({ kind: "expired" });
      } else {
        setPortalState({ kind: "loaded", data: loaded });
      }
    }
    void hydrate();
    const onHashChange = () => {
      void hydrate();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      active = false;
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  function handleLookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailStatus(null);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    startSend(async () => {
      const result = await requestClientPortalAction(email);
      if (result.ok) {
        setEmailStatus("sent");
      } else {
        setEmailStatus(result.code === "invalid_email" ? "invalid" : "failed");
      }
    });
  }

  async function handleOpenContract(bookingId: string) {
    if (!token) return;
    setOpeningBookingId(bookingId);
    setActionMessage(null);
    const result = await openContractFromPortalAction(token, bookingId);
    setOpeningBookingId(null);
    if (result.ok) {
      window.location.assign(result.contractUrl);
    } else {
      setActionMessage(tb("errorExpired"));
    }
  }

  async function handleWithdraw(entryId: string) {
    if (!token) return;
    setWithdrawingId(entryId);
    setActionMessage(null);
    const result = await withdrawWaitlistFromPortalAction(token, entryId);
    setWithdrawingId(null);
    if (result.ok) {
      setActionMessage(t("withdrawnDone"));
      const refreshed = await loadClientPortalAction(token);
      if (refreshed) setPortalState({ kind: "loaded", data: refreshed });
    } else {
      setActionMessage(tb("errorFailed"));
    }
  }

  function resetToLookup() {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setToken("");
    setPortalState({ kind: "idle" });
    setActionMessage(null);
  }

  return (
    <div className="grid gap-6">
      {portalState.kind === "loading" && (
        <div className="panel">
          <p className="text-muted">{t("loading")}</p>
        </div>
      )}

      {portalState.kind === "loaded" && (
        <div className="grid gap-6">
          <div className="panel flex flex-wrap items-center justify-between gap-3">
            <p className="font-semibold">{t("signedInAs", { email: portalState.data.email })}</p>
            <button type="button" className="month-link" onClick={resetToLookup}>
              {t("requestNewLink")}
            </button>
          </div>

          {actionMessage && (
            <p role="status" className="panel py-3 text-sm font-semibold">{actionMessage}</p>
          )}

          <section className="grid gap-4">
            <h2 className="text-xl font-bold tracking-tight">{t("bookingsHeading")}</h2>
            {portalState.data.bookings.length === 0 ? (
              <p className="panel text-sm text-muted">{t("noBookings")}</p>
            ) : (
              <ul className="grid gap-4">
                {portalState.data.bookings.map((item) => (
                  <li key={item.id} className="panel grid gap-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold tracking-widest text-muted uppercase">{item.artistName}</p>
                        <h3 className="mt-0.5 text-xl font-bold tracking-tight">{item.reference}</h3>
                      </div>
                      <span
                        className="status-badge"
                        data-status={
                          item.status === "confirmed" || item.status === "completed"
                            ? "available"
                            : item.status === "inquiry" || item.status === "held" || item.status === "contract_signed"
                              ? "pending"
                              : "unavailable"
                        }
                      >
                        {tb(`statuses.${item.status}`)}
                      </span>
                    </div>

                    <div className="grid gap-1.5 border-t border-rule pt-4 text-sm">
                      <p>
                        <strong>{item.eventType || "—"}</strong> · {item.locationCity}
                      </p>
                      <ul className="grid gap-1 text-muted">
                        {item.slots.map((slot, index) => (
                          <li key={index}>{formatSlotSummary(slot, locale)}</li>
                        ))}
                      </ul>
                      {item.expiresAt && (
                        <p className="text-xs text-muted">
                          {tb(item.status === "inquiry" ? "requestExpires" : "deadline")}: {formatBucharestDateTime(new Date(item.expiresAt), locale)}
                        </p>
                      )}
                      {item.declinedReason && (
                        <p className="text-xs text-muted">
                          {tb("declinedReason")}: {item.declinedReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-4">
                      {item.canSignContract && (
                        <button
                          type="button"
                          className="primary text-sm"
                          disabled={openingBookingId === item.id}
                          onClick={() => void handleOpenContract(item.id)}
                        >
                          {openingBookingId === item.id ? t("openingContract") : t("signContract")}
                        </button>
                      )}
                      {item.contractDownloadPath && (
                        <a href={item.contractDownloadPath} className="primary text-sm">
                          {t("downloadPdf")}
                        </a>
                      )}
                      {item.whatsappUrl && (
                        <a
                          href={item.whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="month-link"
                        >
                          {t("sendWhatsapp")} ↗
                        </a>
                      )}
                      <Link
                        className="text-link ml-auto"
                        href={{ pathname: "/artists/[slug]", params: { slug: item.artistSlug } }}
                      >
                        {t("openArtist")}
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="grid gap-4">
            <h2 className="text-xl font-bold tracking-tight">{t("waitlistHeading")}</h2>
            {portalState.data.waitlist.length === 0 ? (
              <p className="panel text-sm text-muted">{t("noWaitlist")}</p>
            ) : (
              <ul className="grid gap-4">
                {portalState.data.waitlist.map((entry) => (
                  <li key={entry.id} className="panel grid gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-bold">{entry.artistName}</p>
                        <p className="text-sm text-muted">
                          {formatSlotSummary({ eventDate: entry.eventDate, start: entry.start, end: entry.end }, locale)}
                        </p>
                      </div>
                      <span
                        className="status-badge"
                        data-status={entry.status === "offered" ? "available" : entry.status === "waiting" ? "pending" : "unavailable"}
                      >
                        {tw(`statuses.${entry.status}`)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div className="flex flex-wrap gap-2">
                        {!entry.verified && entry.status === "waiting" && (
                          <span className="count-badge">{t("unverifiedBadge")}</span>
                        )}
                        {entry.aheadCount !== null && (
                          <span className="count-badge">{t("aheadCount", { count: entry.aheadCount })}</span>
                        )}
                        {entry.claimExpiresAt && (
                          <span className="count-badge">
                            {t("claimDeadline", { date: formatBucharestDateTime(new Date(entry.claimExpiresAt), locale) })}
                          </span>
                        )}
                      </div>
                      {(entry.status === "waiting" || entry.status === "offered") && (
                        <button
                          type="button"
                          className="month-link"
                          disabled={withdrawingId === entry.id}
                          onClick={() => void handleWithdraw(entry.id)}
                        >
                          {withdrawingId === entry.id ? t("withdrawing") : t("withdraw")}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {portalState.kind !== "loaded" && (
        <section className="panel grid gap-4">
          {portalState.kind === "expired" && (
            <p role="alert" className="text-sm font-semibold text-alert">{t("expired")}</p>
          )}
          <div>
            <h2 className="text-xl font-bold tracking-tight">{t("lookupHeading")}</h2>
            <p className="mt-1 text-sm text-muted">{t("lookupHint")}</p>
          </div>
          <form className="grid gap-4" onSubmit={handleLookup}>
            <label className="field">
              {t("email")}
              <input type="email" name="email" required autoComplete="email" maxLength={254} {...noPasswordManager} />
            </label>
            {emailStatus === "sent" && (
              <p role="status" className="text-sm font-semibold">{t("checkInbox")}</p>
            )}
            {emailStatus === "invalid" && (
              <p role="alert" className="text-sm font-semibold text-alert">{t("invalidEmail")}</p>
            )}
            {emailStatus === "failed" && (
              <p role="alert" className="text-sm font-semibold text-alert">{t("failed")}</p>
            )}
            <button type="submit" className="primary w-full sm:w-fit" disabled={sending}>
              {sending ? t("sending") : t("sendLink")}
            </button>
          </form>
        </section>
      )}

      {recent.length > 0 && (
        <section className="panel grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold tracking-tight">{t("recentHeading")}</h2>
              <p className="text-xs text-muted">{t("recentHint")}</p>
            </div>
            <button
              type="button"
              className="text-link text-xs text-muted"
              onClick={() => {
                clearRecentShares();
                setRecent([]);
              }}
            >
              {t("clearRecent")}
            </button>
          </div>
          <ul className="divide-y divide-rule">
            {recent.map((item) => (
              <li key={item.shareToken} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-bold">{item.reference}</p>
                  <p className="text-sm text-muted">{item.artistName}</p>
                </div>
                <Link
                  className="month-link"
                  href={{ pathname: "/booking/[token]", params: { token: item.shareToken } }}
                >
                  {t("openTracking")} →
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
