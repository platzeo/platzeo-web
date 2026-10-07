import { defineConfig, devices } from "@playwright/test";
import { TEST_ORIGIN } from "./scripts/test-env.mjs";

// Browser tests: `npm run test:e2e`. They run against the same test server
// as the API tests (tests/setup/e2e.global.ts starts it). See tests/README.md.
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "tests/.output/e2e-results",
  globalSetup: "./tests/setup/e2e.global.ts",
  // Tests isolate themselves with unique slugs and addresses, so files and
  // tests may run side by side.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS) || 3,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: "tests/.output/e2e-report", open: "never" }],
    ["json", { outputFile: "tests/.output/e2e-results.json" }],
  ],
  use: {
    baseURL: TEST_ORIGIN,
    browserName: "chromium",
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "off",
  },
  // Three widths. Chromium everywhere: it resolves `<slug>.localhost` itself.
  projects: [
    {
      name: "desktop",
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "tablet",
      use: {
        ...devices["Galaxy Tab S9"],
        viewport: { width: 820, height: 1180 },
      },
    },
    {
      name: "phone",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
