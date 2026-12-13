import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ThemeProvider } from "next-themes";
import { routing } from "@/i18n/routing";
import { getActor } from "@/server/auth";
import "@fontsource-variable/dm-sans";
import "../globals.css";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: "Home" });
  return { title: t("metadataTitle"), description: t("description") };
}

export default async function Layout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const actor = await getActor();
  const storageKey = actor ? `account-theme-${actor.id}` : "theme";
  const preference = actor?.themePreference ?? "system";

  return (
    <html lang={locale} className={preference === "system" ? undefined : preference} suppressHydrationWarning>
      <body>
        {/* Prime next-themes from Postgres before paint. Removing the key resets other tabs. */}
        {actor && <script data-key={storageKey} data-theme={preference} dangerouslySetInnerHTML={{
          __html: "try{const {key,theme}=document.currentScript.dataset;localStorage.setItem(key,theme)}catch{}",
        }} />}
        <ThemeProvider key={storageKey} storageKey={storageKey} attribute="class"
          defaultTheme={preference} enableSystem disableTransitionOnChange>
          <NextIntlClientProvider>{children}</NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
