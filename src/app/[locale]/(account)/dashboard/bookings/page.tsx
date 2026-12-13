import { getLocale, getTranslations } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";
import { listDashboardBookings } from "@/server/booking/queries";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import { getDb } from "@/server/db";

const filterStatuses = ["inquiry", "held", "contract_signed", "confirmed", "declined", "expired", "cancelled"] as const;
type FilterStatus = (typeof filterStatuses)[number];

function parseStatus(value: unknown): FilterStatus | undefined {
  return typeof value === "string" && (filterStatuses as readonly string[]).includes(value)
    ? (value as FilterStatus)
    : undefined;
}

export default async function DashboardBookingsPage({
  searchParams,
}: PageProps<"/[locale]/dashboard/bookings">) {
  const actor = await getActor();
  const locale = await getLocale();
  if (!actor) return redirect({ locale, href: "/login" });

  const statusFilter = parseStatus((await searchParams).status);
  const bookings = await listDashboardBookings(getDb(), actor, statusFilter);
  const t = await getTranslations("Booking");

  return (
    <>
      <h1>{t("dashboardTitle")}<span className="text-accent">.</span></h1>
      <nav aria-label={t("dashboardTitle")} className="mt-6 flex flex-wrap gap-2">
        <Link className="genre" href="/dashboard/bookings" aria-current={statusFilter ? undefined : "page"}>
          {t("allStatuses")}
        </Link>
        {filterStatuses.map((status) => (
          <Link
            key={status}
            className="genre"
            href={{ pathname: "/dashboard/bookings", query: { status } }}
            aria-current={statusFilter === status ? "page" : undefined}
          >
            {t(`statuses.${status}`)}
          </Link>
        ))}
      </nav>

      {bookings.length === 0 ? (
        <p className="mt-10 text-muted">{t("emptyBookings")}</p>
      ) : (
        <ul className="mt-8 grid gap-4">
          {bookings.map((item) => (
            <li key={item.id} className="panel flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 grid gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <strong className="text-lg tracking-tight">{item.reference}</strong>
                  <span className="status-badge" data-status={item.status === "confirmed" ? "available" : item.status === "inquiry" || item.status === "held" || item.status === "contract_signed" ? "pending" : "unavailable"}>
                    {t(`statuses.${item.status}`)}
                  </span>
                </div>
                <p className="text-sm">
                  <strong>{item.artistName}</strong> · {item.clientName} · {item.locationCity}
                </p>
                <ul className="text-sm text-muted">
                  {item.slots.map((slot, index) => (
                    <li key={index}>{formatSlotSummary(slot, locale)}</li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2 text-xs text-muted">
                  <span className="count-badge">{t(item.whatsappClicked ? "whatsappClicked" : "whatsappNotClicked")}</span>
                  <span className="count-badge">{t(item.contractSigned ? "contractSignedBadge" : "contractPendingBadge")}</span>
                  {item.avansPaid && <span className="count-badge">{t("avansPaidBadge")}</span>}
                  {item.expiresAt && (
                    <span className="count-badge">
                      {t("deadline")}: {formatBucharestDateTime(new Date(item.expiresAt), locale)}
                    </span>
                  )}
                </div>
              </div>
              <Link className="month-link shrink-0" href={{ pathname: "/dashboard/bookings/[id]", params: { id: item.id } }}>
                {t("viewBooking")} →
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
