import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ShareViewActions } from "@/components/share-view-actions";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { loadShareView } from "@/server/booking/queries";
import { formatBucharestDateTime, formatSlotSummary } from "@/server/booking/whatsapp";
import { getDb } from "@/server/db";

export default async function ShareBookingPage({ params }: PageProps<"/[locale]/booking/[token]">) {
  const { locale, token } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const view = await loadShareView(getDb(), token, locale);
  if (!view) notFound();
  const t = await getTranslations("Booking");

  return (
    <div className="mx-auto max-w-2xl">
      <Link className="text-link text-muted hover:text-ink" href={{ pathname: "/artists/[slug]", params: { slug: view.artistSlug } }}>
        ← {t("backToArtist")}
      </Link>
      <div className="panel mt-6 grid gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold tracking-widest text-muted uppercase">{t("shareTitle")}</p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">{view.reference}</h1>
          </div>
          <span className="status-badge" data-status={view.status === "confirmed" ? "available" : view.status === "inquiry" || view.status === "held" || view.status === "contract_signed" ? "pending" : "unavailable"}>
            {t(`statuses.${view.status}`)}
          </span>
        </div>

        <dl className="grid gap-4 border-t border-rule pt-5 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("artist")}</dt>
            <dd className="mt-1 font-semibold">{view.artistName}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("event")}</dt>
            <dd className="mt-1 font-semibold">{view.eventType || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted uppercase">{t("city")}</dt>
            <dd className="mt-1 font-semibold">{view.locationCity}</dd>
          </div>
          {view.expiresAt && (
            <div>
              <dt className="text-xs font-semibold text-muted uppercase">{t(view.status === "inquiry" ? "requestExpires" : "deadline")}</dt>
              <dd className="mt-1 font-semibold">{formatBucharestDateTime(new Date(view.expiresAt), locale)}</dd>
            </div>
          )}
        </dl>

        <div className="border-t border-rule pt-5">
          <h2 className="text-sm font-bold tracking-wide text-muted uppercase">{t("schedule")}</h2>
          <ul className="mt-2 grid gap-1.5">
            {view.slots.map((slot, index) => (
              <li key={index} className="font-semibold">{formatSlotSummary(slot, locale)}</li>
            ))}
          </ul>
        </div>

        {view.declinedReason && (
          <div className="border-t border-rule pt-5">
            <h2 className="text-sm font-bold tracking-wide text-muted uppercase">{t("declinedReason")}</h2>
            <p className="mt-1 text-pretty">{view.declinedReason}</p>
          </div>
        )}

        <div className="border-t border-rule pt-5">
          <ShareViewActions
            token={token}
            whatsappUrl={view.whatsappUrl}
            shareUrl={view.shareUrl}
            initialClicked={view.whatsappClicked}
          />
        </div>

        <p className="border-t border-rule pt-4 text-xs text-muted">{t("shareNotice")}</p>
      </div>
    </div>
  );
}
