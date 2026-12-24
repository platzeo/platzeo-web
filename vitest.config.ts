import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("./", import.meta.url));

// Two projects, run separately:
//   unit  pure logic, no server, no database        npm run test:unit
//   api   real HTTP against the test server         npm run test:api
// Browser tests are Playwright (playwright.config.ts). See tests/README.md.
export default defineConfig({
  resolve: {
    // Same `@/…` alias as tsconfig.json.
    alias: [{ find: /^@\//, replacement: root }],
  },
  test: {
    environment: "node",
    reporters: ["default", "json"],
    // The npm scripts give each suite its own file next to this one.
    outputFile: { json: "tests/.output/vitest-results.json" },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          // The production server runs in UTC, restaurants live in
          // Europe/Berlin and developers' machines in whatever they like.
          // Pure logic must not care; UTC is the default it is checked under.
          env: { TZ: "UTC" },
        },
      },
      {
        extends: true,
        test: {
          name: "api",
          include: ["tests/api/**/*.test.ts"],
          globalSetup: ["tests/setup/api.global.ts"],
          setupFiles: ["tests/setup/api.setup.ts"],
          // One server and one database: all files share a single worker and
          // run one after the other, and each may reset the database in
          // beforeAll.
          pool: "forks",
          poolOptions: { forks: { singleFork: true } },
          // For the tests of one file marked `concurrent`.
          maxConcurrency: 8,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
