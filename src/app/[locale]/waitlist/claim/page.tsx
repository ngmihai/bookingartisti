import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { WaitlistClaimPanel } from "@/components/waitlist-claim-panel";
import { routing } from "@/i18n/routing";
import { listEventTypes } from "@/server/booking/queries";
import { getDb } from "@/server/db";

export default async function WaitlistClaimPage({ params }: PageProps<"/[locale]/waitlist/claim">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const eventTypes = await listEventTypes(getDb(), locale);
  return <WaitlistClaimPanel eventTypes={eventTypes} />;
}
