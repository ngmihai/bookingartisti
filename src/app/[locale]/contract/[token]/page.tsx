import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { ContractForm } from "@/components/contract-form";
import { routing } from "@/i18n/routing";
import { loadContractContext } from "@/server/booking/queries";
import { getDb } from "@/server/db";

export default async function ContractPage({ params }: PageProps<"/[locale]/contract/[token]">) {
  const { locale, token } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const context = await loadContractContext(getDb(), token);
  if (!context) notFound();
  return <ContractForm token={token} {...context} />;
}
