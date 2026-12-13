import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile();
const baseURL = "http://localhost:3100";

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // The invitation spec already opens a separate mobile context for the artist.
    { name: "mobile", testIgnore: "artists.spec.ts", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "npm run start -- --hostname localhost --port 3100",
    url: baseURL,
    env: {
      BETTER_AUTH_URL: baseURL,
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      MAILPIT_URL: "http://127.0.0.1:38179",
      EMAIL_FROM: "test@example.invalid",
      RESEND_API_KEY: "",
      BLOB_READ_WRITE_TOKEN: "",
    },
  },
});
