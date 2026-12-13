import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { ActionReview } from "@/components/action-review";
import { routing } from "@/i18n/routing";

export default async function BookingActionPage({ params }: PageProps<"/[locale]/booking/action">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <ActionReview />;
}
