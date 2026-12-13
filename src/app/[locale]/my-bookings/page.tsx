import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ClientPortal } from "@/components/client-portal";
import { routing } from "@/i18n/routing";

export async function generateMetadata({ params }: PageProps<"/[locale]/my-bookings">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: "MyBookings" });
  return {
    title: `${t("title")} — BookingArtisti`,
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}

export default async function MyBookingsPage({ params }: PageProps<"/[locale]/my-bookings">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("MyBookings");

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="public-title">{t("title")}<span className="text-accent">.</span></h1>
      <p className="mt-4 max-w-xl text-muted">{t("subtitle")}</p>
      <div className="mt-8">
        <ClientPortal />
      </div>
    </div>
  );
}
