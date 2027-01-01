import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  outputDir: "../test-results",
  retries: 0,
  workers: 2,
  timeout: 45_000,
  use: { launchOptions: { executablePath: process.env.LOCAL_CHROMIUM || undefined } },
});
