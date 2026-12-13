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
    "/dashboard/bookings": { ro: "/dashboard/rezervari", en: "/dashboard/bookings" },
    "/dashboard/bookings/[id]": { ro: "/dashboard/rezervari/[id]", en: "/dashboard/bookings/[id]" },
    "/artists": { ro: "/artisti", en: "/artists" },
    "/artists/[slug]": { ro: "/artisti/[slug]", en: "/artists/[slug]" },
    "/booking/[token]": { ro: "/rezervare/[token]", en: "/booking/[token]" },
    "/booking/action": { ro: "/rezervare/actiune", en: "/booking/action" },
    "/contract/[token]": "/contract/[token]",
  },
});
