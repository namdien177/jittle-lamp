import { defineConfig } from "playwright/test";

// Every test gets its own API, database and web server (support/fixtures.ts), so tests run in any
// order and side by side. Only the web build, the sign-in keys and the sample recording are shared.
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  globalSetup: "./stack/global-setup.ts",
  outputDir: "./.results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 4,
  timeout: 45_000,
  expect: { timeout: 7_000 },
  reporter: process.env.CI ? [["list"], ["junit", { outputFile: ".results/junit.xml" }]] : "list",
  use: {
    viewport: { width: 1440, height: 900 },
    actionTimeout: 7_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  }
});
