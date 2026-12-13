import { getLocale, getTranslations } from "next-intl/server";
import { AccessForm } from "@/components/access-form";
import { Record } from "@/components/record";
import { redirect } from "@/i18n/navigation";
import { getActor } from "@/server/auth";

export default async function Login() {
  if (await getActor()) redirect({ href: "/dashboard", locale: await getLocale() });
  const t = await getTranslations("Home");
  return (
    <div className="hero grid flex-1 items-center">
      <AccessForm />
      <Record brand={t("brand")} />
    </div>
  );
}
