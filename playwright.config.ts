import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile();
const baseURL = "http://localhost:3100";
const testCronSecret = process.env.E2E_CRON_SECRET || "e2e-test-cron-secret-bookingartisti";

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL },
  projects: [
    { name: "desktop", testIgnore: /booking-flow\.spec\.ts|waitlist-portal\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    // Specs that bind the shared local inbox run exclusively against 127.0.0.1:38179.
    {
      name: "booking",
      dependencies: ["desktop"],
      testMatch: "booking-flow.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "waitlist",
      dependencies: ["booking"],
      testMatch: "waitlist-portal.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    { name: "mobile", testIgnore: /artists\.spec\.ts|booking-flow\.spec\.ts|waitlist-portal\.spec\.ts|launch\.spec\.ts/, use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "npm run start -- --hostname localhost --port 3100",
    url: baseURL,
    env: {
      BETTER_AUTH_URL: baseURL,
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      CRON_SECRET: testCronSecret,
      MAILPIT_URL: "http://127.0.0.1:38179",
      EMAIL_FROM: "test@example.invalid",
      RESEND_API_KEY: "",
      BLOB_READ_WRITE_TOKEN: "",
    },
  },
});
