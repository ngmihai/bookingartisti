import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

export default withNextIntl({
  devIndicators: false,
  // 4 MiB image plus form fields and multipart overhead.
  experimental: { serverActions: { bodySizeLimit: "4.25mb" } },
  serverExternalPackages: ["@react-email/render"],
});
