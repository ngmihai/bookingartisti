import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { WaitlistVerifyPanel } from "@/components/waitlist-verify-panel";
import { routing } from "@/i18n/routing";

export default async function WaitlistVerifyPage({ params }: PageProps<"/[locale]/waitlist/verify">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <WaitlistVerifyPanel />;
}
