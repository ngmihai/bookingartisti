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
    "/dashboard/agency": "/dashboard/agency",
    "/dashboard/[id]": "/dashboard/[id]",
    "/dashboard/bookings": { ro: "/dashboard/rezervari", en: "/dashboard/bookings" },
    "/dashboard/bookings/[id]": { ro: "/dashboard/rezervari/[id]", en: "/dashboard/bookings/[id]" },
    "/dashboard/waitlist": { ro: "/dashboard/lista-asteptare", en: "/dashboard/waitlist" },
    "/artists": { ro: "/artisti", en: "/artists" },
    "/artists/[slug]": { ro: "/artisti/[slug]", en: "/artists/[slug]" },
    "/my-bookings": { ro: "/rezervarile-mele", en: "/my-bookings" },
    "/booking/[token]": { ro: "/rezervare/[token]", en: "/booking/[token]" },
    "/booking/action": { ro: "/rezervare/actiune", en: "/booking/action" },
    "/contract/[token]": "/contract/[token]",
    "/waitlist/verify": { ro: "/lista-asteptare/confirma", en: "/waitlist/verify" },
    "/waitlist/claim": { ro: "/lista-asteptare/revendica", en: "/waitlist/claim" },
    "/waitlist/withdraw": { ro: "/lista-asteptare/retragere", en: "/waitlist/withdraw" },
  },
});
