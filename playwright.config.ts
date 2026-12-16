import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const hasProductionBuild = fs.existsSync(
  path.join(process.cwd(), ".next", "BUILD_ID")
);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3456",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: hasProductionBuild
      ? "npx next start -p 3456 -H 127.0.0.1"
      : "npx next dev -p 3456 -H 127.0.0.1",
    url: "http://127.0.0.1:3456/login",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      APP_ENV: "test",
      APP_URL: "http://127.0.0.1:3456",
      AUTH_SECRET: "playwright-e2e-mock-auth-secret-20261216",
      ADMIN_EMAIL: "e2e-admin@studio.local",
      ADMIN_INITIAL_PASSWORD: "e2e-password-2026",
      GEMINI_API_KEY: "",
      KLING_API_KEY: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
