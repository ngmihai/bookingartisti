export function publicOrigin() {
  if (!process.env.BETTER_AUTH_URL) return "http://localhost:3000";
  return appOrigin();
}

export function appOrigin() {
  const url = new URL(process.env.BETTER_AUTH_URL ?? "");
  if (url.protocol !== "https:" && !isLoopback(url)) throw new Error("HTTPS is required.");
  return url.origin;
}

export function isLoopback(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function localDemo() {
  if (process.env.ALLOW_DEMO_DATA !== "true") return false;
  if (!process.env.BETTER_AUTH_URL) return process.env.NODE_ENV !== "production";
  try {
    return isLoopback(new URL(appOrigin()));
  } catch {
    return false;
  }
}
