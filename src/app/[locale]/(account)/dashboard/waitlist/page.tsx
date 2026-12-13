import { getLocale, getTranslations } from "next-intl/server";
import { WaitlistOverrideButton } from "@/components/waitlist-override-button";
import { Link, redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";
import { listDashboardWaitlist } from "@/server/booking/waitlist";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import { getDb } from "@/server/db";

const filterStatuses = ["waiting", "offered", "claimed", "lapsed", "withdrawn", "closed"] as const;
type FilterStatus = (typeof filterStatuses)[number];

function parseStatus(value: unknown): FilterStatus | undefined {
  return typeof value === "string" && (filterStatuses as readonly string[]).includes(value)
    ? (value as FilterStatus)
    : undefined;
}

export default async function DashboardWaitlistPage({
  searchParams,
}: PageProps<"/[locale]/dashboard/waitlist">) {
  const actor = await getActor();
  const locale = await getLocale();
  if (!actor) return redirect({ locale, href: "/login" });

  const statusFilter = parseStatus((await searchParams).status);
  const entries = await listDashboardWaitlist(getDb(), actor, statusFilter);
  const t = await getTranslations("Waitlist");
  const tb = await getTranslations("Booking");

  return (
    <>
      <h1>{t("dashboardTitle")}<span className="text-accent">.</span></h1>
      <nav aria-label={t("dashboardTitle")} className="mt-6 flex flex-wrap gap-2">
        <Link className="genre" href="/dashboard/waitlist" aria-current={statusFilter ? undefined : "page"}>
          {tb("allStatuses")}
        </Link>
        {filterStatuses.map((status) => (
          <Link
            key={status}
            className="genre"
            href={{ pathname: "/dashboard/waitlist", query: { status } }}
            aria-current={statusFilter === status ? "page" : undefined}
          >
            {t(`statuses.${status}`)}
          </Link>
        ))}
      </nav>

      {entries.length === 0 ? (
        <p className="mt-10 text-muted">{t("dashboardEmpty")}</p>
      ) : (
        <ul className="mt-8 grid gap-4">
          {entries.map((entry) => (
            <li key={entry.id} className="panel flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 grid gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <strong className="text-lg tracking-tight">{entry.artistName}</strong>
                  <span
                    className="status-badge"
                    data-status={entry.status === "offered" || entry.status === "claimed" ? "available" : entry.status === "waiting" ? "pending" : "unavailable"}
                  >
                    {t(`statuses.${entry.status}`)}
                  </span>
                </div>
                <p className="text-sm font-semibold">
                  {formatSlotSummary({ eventDate: entry.eventDate, start: entry.start, end: entry.end }, locale)}
                </p>
                <p className="text-sm text-muted">
                  {entry.clientName} · {entry.clientEmail} · {entry.clientPhone}
                </p>
                <div className="flex flex-wrap gap-2 text-xs text-muted">
                  <span className="count-badge">{t(entry.verified ? "verifiedLabel" : "unverifiedLabel")}</span>
                  {entry.claimExpiresAt && entry.status === "offered" && (
                    <span className="count-badge">
                      {t("claimHoldUntil", { date: formatBucharestDateTime(new Date(entry.claimExpiresAt), locale) })}
                    </span>
                  )}
                </div>
              </div>
              {entry.status === "waiting" && (
                <div className="shrink-0">
                  <WaitlistOverrideButton entryId={entry.id} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
