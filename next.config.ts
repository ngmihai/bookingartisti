import createNextIntlPlugin from "next-intl/plugin";
import { loadLegacyRedirects } from "./src/redirects";

const withNextIntl = createNextIntlPlugin();

const isDev = process.env.NODE_ENV === "development";
const isHttpsHost = Boolean(process.env.BETTER_AUTH_URL?.startsWith("https://"));

const cspDirectives = [
  "default-src 'self'",
  isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com"
    : "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const privatePaths = [
  "/rezervare/:path*",
  "/en/booking/:path*",
  "/rezervarile-mele",
  "/en/my-bookings",
  "/contract/:path*",
  "/en/contract/:path*",
  "/lista-asteptare/:path*",
  "/en/waitlist/:path*",
  "/dashboard/:path*",
  "/en/dashboard/:path*",
  "/verify",
  "/en/verify",
  "/api/v1/calendar/:path*",
  "/api/auth/:path*",
  "/api/mcp",
  "/api/v1/ask",
];

export default withNextIntl({
  devIndicators: false,
  // Match the exact WebP variants served by /api/v1/photos/[id].
  images: { imageSizes: [128, 256], deviceSizes: [512, 1024, 1600] },
  // 4 MiB image plus form fields and multipart overhead.
  experimental: { serverActions: { bodySizeLimit: "4.25mb" } },
  serverExternalPackages: ["@react-email/render", "@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/*": ["./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf", "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"],
  },
  async redirects() {
    return loadLegacyRedirects();
  },
  async headers() {
    const globalHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Content-Security-Policy", value: cspDirectives },
      ...(isHttpsHost ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
    ];

    const privateHeaders = [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ];

    return [
      { source: "/:path*", headers: globalHeaders },
      ...privatePaths.map((source) => ({ source, headers: privateHeaders })),
    ];
  },
});
