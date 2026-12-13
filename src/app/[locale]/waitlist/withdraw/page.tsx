import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { WaitlistWithdrawPanel } from "@/components/waitlist-withdraw-panel";
import { routing } from "@/i18n/routing";

export default async function WaitlistWithdrawPage({ params }: PageProps<"/[locale]/waitlist/withdraw">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <WaitlistWithdrawPanel />;
}
