import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

export default withNextIntl({
  devIndicators: false,
  // 4 MiB image plus form fields and multipart overhead.
  experimental: { serverActions: { bodySizeLimit: "4.25mb" } },
  serverExternalPackages: ["@react-email/render", "@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/*": ["./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf", "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"],
  },
});
