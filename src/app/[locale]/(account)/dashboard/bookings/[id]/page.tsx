import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { BookingManage } from "@/components/booking-manage";
import { Link, redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";
import { loadDashboardBookingDetail } from "@/server/booking/queries";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import { getDb } from "@/server/db";

export default async function DashboardBookingDetailPage({
  params,
}: PageProps<"/[locale]/dashboard/bookings/[id]">) {
  const actor = await getActor();
  const locale = await getLocale();
  if (!actor) return redirect({ locale, href: "/login" });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const detail = await loadDashboardBookingDetail(getDb(), actor, id, locale);
  if (!detail) notFound();
  const t = await getTranslations("Booking");

  return (
    <div className="grid gap-6">
      <Link className="text-link w-fit" href="/dashboard/bookings">← {t("backToBookings")}</Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold tracking-widest text-muted uppercase">{detail.artistName}</p>
          <h1>{detail.reference}<span className="text-accent">.</span></h1>
        </div>
        <span className="status-badge" data-status={detail.status === "confirmed" ? "available" : detail.status === "inquiry" || detail.status === "held" || detail.status === "contract_signed" ? "pending" : "unavailable"}>
          {t(`statuses.${detail.status}`)}
        </span>
      </div>

      <div className="workspace">
        <div className="grid gap-5">
          <section className="panel grid gap-4">
            <h2>{t("clientContact")}</h2>
            <dl className="grid gap-2 text-sm">
              <div><dt className="text-muted">{t("name")}</dt><dd className="font-semibold">{detail.clientName}</dd></div>
              <div><dt className="text-muted">{t("email")}</dt><dd className="font-semibold break-all">{detail.clientEmail}</dd></div>
              <div><dt className="text-muted">{t("phone")}</dt><dd className="font-semibold">{detail.clientPhone}</dd></div>
              <div><dt className="text-muted">{t("event")}</dt><dd className="font-semibold">{detail.eventType || "—"}</dd></div>
              <div><dt className="text-muted">{t("city")}</dt><dd className="font-semibold">{detail.locationCity}</dd></div>
              {detail.locationVenue && (
                <div><dt className="text-muted">{t("venue")}</dt><dd className="font-semibold">{detail.locationVenue}</dd></div>
              )}
            </dl>
            {detail.message && (
              <div className="border-t border-rule pt-3 text-sm">
                <p className="text-muted">{t("messageLabel")}</p>
                <p className="mt-1 text-pretty">{detail.message}</p>
              </div>
            )}
            <div className="border-t border-rule pt-3">
              <p className="text-xs font-bold tracking-wide text-muted uppercase">{t("schedule")}</p>
              <ul className="mt-1.5 grid gap-1 text-sm font-semibold">
                {detail.slots.map((slot, index) => (
                  <li key={index}>{formatSlotSummary(slot, locale)}</li>
                ))}
              </ul>
              {detail.activeHold?.expiresAt && (
                <p className="mt-2 text-xs text-muted">
                  {t("deadline")}: {formatBucharestDateTime(new Date(detail.activeHold.expiresAt), locale)}
                </p>
              )}
              <p className="mt-2 text-xs text-muted">
                {detail.whatsappClickedAt
                  ? `${t("whatsappClicked")} (${formatBucharestDateTime(new Date(detail.whatsappClickedAt), locale)})`
                  : t("whatsappNotClicked")}
              </p>
            </div>
          </section>

          {detail.contracts.length > 0 && (
            <section className="panel grid gap-4">
              <h2>{t("contractSection")}</h2>
              {detail.contracts.map((contract) => (
                <div key={contract.id} className="grid gap-3 border-t border-rule pt-3 first:border-t-0 first:pt-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="count-badge">
                      {t("templateMeta", { key: contract.templateKey, version: contract.templateVersion })}
                    </span>
                    {contract.signedAt && (
                      <span className="text-xs text-muted">
                        {formatBucharestDateTime(new Date(contract.signedAt), locale)}
                      </span>
                    )}
                  </div>
                  <a href={contract.downloadPath} className="primary w-fit text-sm">
                    {t("downloadPdf")}
                  </a>
                  {contract.sensitiveValues && Object.keys(contract.sensitiveValues).length > 0 && (
                    <div className="rounded-xl border border-rule bg-paper p-3 text-sm">
                      <p className="text-xs font-bold text-muted uppercase">{t("sensitiveSection")}</p>
                      <dl className="mt-2 grid gap-1">
                        {Object.entries(contract.sensitiveValues).map(([key, value]) => (
                          <div key={key} className="flex justify-between gap-2">
                            <dt className="text-muted">{key}</dt>
                            <dd className="font-semibold">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>

        <div className="grid gap-5">
          <BookingManage
            bookingId={detail.id}
            status={detail.status}
            isAdmin={actor.role === "admin"}
            defaultFeeMinor={detail.feeMinor}
            defaultAvansMinor={detail.avansAmountMinor}
            defaultCurrency={detail.currency}
            shareLastViewedAt={detail.shareTokenMeta?.lastViewedAt ?? null}
          />

          <section className="panel grid gap-3">
            <h2>{t("auditSection")}</h2>
            <ul className="divide-y divide-rule text-sm">
              {detail.audit.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="font-semibold">{entry.action}</span>
                  <span className="text-xs text-muted">
                    {entry.actorType} · {formatBucharestDateTime(new Date(entry.at), locale)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
