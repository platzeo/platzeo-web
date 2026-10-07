import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { sql } from "../helpers/db";
import { TEST_DATABASE_URL } from "../helpers/env";

// Migrations are hand-written SQL, so nothing else guarantees that the
// database they produce matches lib/db/schema.ts. The global setup has just
// applied every pending migration to platzeo_test.
describe("database schema", () => {
  it("has every migration file applied", async () => {
    const rows = await sql<{ n: number }[]>`select count(*)::int as n from _migrations`;
    expect(rows[0].n).toBeGreaterThan(40);
  });

  it("matches lib/db/schema.ts (scripts/check-schema-drift.ts)", () => {
    const res = spawnSync(
      process.execPath,
      [join(WEB_DIR, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/check-schema-drift.ts"],
      {
        cwd: WEB_DIR,
        encoding: "utf8",
        // Explicit, so the script can never fall back to the URL in .env.
        env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
        timeout: 60_000,
      },
    );
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
  }, 90_000);
});
