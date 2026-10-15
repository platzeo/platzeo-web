import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkLocalDatabaseUrl } from "@/lib/db/seed/guard";

const local = (db: string) => `postgres://platzeo:platzeo@127.0.0.1:54329/${db}`;

describe("database guard of the staff login link (S2SC-06)", () => {
  it.each(["platzeo_audit2", "platzeo_audit", "s3_staff_ui", "s4_staff"])("lets staff-link use the local copy %s", (db) => {
    expect(checkLocalDatabaseUrl(local(db), "1", { allowScratch: true })).toEqual({ ok: true, database: db });
  });

  it.each(["platzeo_audit2", "s3_staff_ui", "s4_staff"])("never lets the seed wipe the copy %s", (db) => {
    expect(checkLocalDatabaseUrl(local(db), "1").ok).toBe(false);
  });

  it.each([
    ["another name", local("platzeo")],
    ["a name that only starts like a copy", local("s3_")],
    ["another host", "postgres://platzeo:platzeo@db.invalid:54329/platzeo_audit2"],
    ["the port of the production tunnel", "postgres://platzeo:platzeo@127.0.0.1:15432/platzeo_audit2"],
  ])("refuses %s even for staff-link", (_name, url) => {
    expect(checkLocalDatabaseUrl(url, "1", { allowScratch: true }).ok).toBe(false);
  });

  it("lets local.mjs pass a copy to staff-link and nothing else", () => {
    const script = join(process.cwd(), "scripts", "local.mjs");
    // An unknown slug makes staff-link stop after the database check, without writing.
    const link = spawnSync(process.execPath, [script, "staff-link", "--db", "s3_does_not_exist", "no-such-slug"], {
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(link.stderr).not.toContain("--db must be one of");
    expect(link.stderr).not.toContain("Refusing to run");
    const seed = spawnSync(process.execPath, [script, "seed", "--db", "platzeo_audit2"], { encoding: "utf8", timeout: 60_000 });
    expect(seed.status).toBe(1);
    expect(seed.stderr).toContain("--db must be one of");
  }, 90_000);
});
