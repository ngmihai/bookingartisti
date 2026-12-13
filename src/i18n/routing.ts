import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["ro", "en"],
  defaultLocale: "ro",
  localePrefix: "as-needed",
  localeDetection: false,
  pathnames: {
    "/": "/",
    "/login": "/login",
    "/verify": "/verify",
    "/dashboard": "/dashboard",
    "/dashboard/[id]": "/dashboard/[id]",
    "/artists": { ro: "/artisti", en: "/artists" },
    "/artists/[slug]": { ro: "/artisti/[slug]", en: "/artists/[slug]" },
  },
});
