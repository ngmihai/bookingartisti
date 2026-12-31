import type { MetadataRoute } from "next";
import { publicOrigin } from "@/server/config";

export default function robots(): MetadataRoute.Robots {
  const origin = publicOrigin();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/api/v1/og?"],
        disallow: [
          "/api/",
          "/dashboard",
          "/en/dashboard",
          "/login",
          "/en/login",
          "/verify",
          "/en/verify",
          "/rezervare",
          "/en/booking",
          "/rezervarile-mele",
          "/en/my-bookings",
          "/contract",
          "/en/contract",
          "/lista-asteptare",
          "/en/waitlist",
        ],
      },
    ],
    sitemap: new URL("/sitemap.xml", origin).href,
  };
}
