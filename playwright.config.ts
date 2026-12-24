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
  // A failed test runs once more only to record a trace: recording every test
  // would slow all of them down. A test that then passes still fails the run.
  retries: 1,
  failOnFlakyTests: true,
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
    trace: "on-first-retry",
    video: "off",
  },
  // Chromium everywhere: it resolves `<slug>.localhost` itself. A test runs on
  // a desktop. It also runs on a tablet or a phone when it carries that tag,
  // which is for tests of layout and touch, and `@no-desktop` leaves the
  // desktop out.
  projects: [
    {
      name: "desktop",
      grepInvert: /@no-desktop/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "tablet",
      grep: /@tablet/,
      use: {
        ...devices["Galaxy Tab S9"],
        viewport: { width: 820, height: 1180 },
      },
    },
    {
      name: "phone",
      grep: /@phone/,
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
