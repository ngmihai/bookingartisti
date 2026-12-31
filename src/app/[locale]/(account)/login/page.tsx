import { getLocale } from "next-intl/server";
import { AccessForm } from "@/components/access-form";
import { redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";

export default async function Login() {
  if (await getActor()) redirect({ href: "/dashboard", locale: await getLocale() });
  return <AccessForm />;
}
