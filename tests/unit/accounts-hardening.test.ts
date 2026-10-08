/**
 * Small pieces of the accounts and sessions hardening that need no server:
 * the documentation seed refuses everything but a local database (seed 8),
 * and the texts of the guest password reset exist in both languages.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guestAccountLang, guestAccountLangFromHeader, guestResetStrings } from "@/lib/guest-account-texts";
import { WEB_DIR } from "../../scripts/test-env.mjs";

describe("the documentation seed (lib/db/seed-docs.ts)", () => {
  const script = join(WEB_DIR, "lib", "db", "seed-docs.ts");
  const tsx = join(WEB_DIR, "node_modules", "tsx", "dist", "cli.mjs");

  /**
   * Runs the script from an empty folder, so no `.env` is anywhere near it,
   * with a database address that cannot be reached whatever the script does.
   */
  function run(databaseUrl: string | undefined) {
    const env: NodeJS.ProcessEnv = { ...process.env, ALLOW_SEED: "1" };
    delete env.DATABASE_URL;
    if (databaseUrl !== undefined) env.DATABASE_URL = databaseUrl;
    return spawnSync(process.execPath, [tsx, script], {
      cwd: mkdtempSync(join(tmpdir(), "platzeo-seed-docs-")),
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
  }

  it("does not load .env", () => {
    const source = readFileSync(script, "utf8");
    expect(source).not.toMatch(/^\s*import\s+["']dotenv/m);
    expect(source).not.toMatch(/require\(["']dotenv/);
    expect(source).toContain("checkLocalDatabaseUrl(");
  });

  it.each([
    ["no DATABASE_URL", undefined, "DATABASE_URL is not set"],
    ["another host", "postgres://user:pw@db.invalid:54329/platzeo_local", "host db.invalid"],
    ["the port of the production tunnel", "postgres://user:pw@localhost.invalid:15432/platzeo", "host localhost.invalid"],
    ["a local database with another name", "postgres://user:pw@127.0.0.1:54329/platzeo", 'database "platzeo"'],
    ["a local address on another port", "postgres://user:pw@127.0.0.1:1/platzeo_local", "port 1"],
    ["a host hidden in the query", "postgres://user:pw@127.0.0.1:54329/platzeo_local?host=db.invalid", "query parameters"],
  ])("refuses %s before it connects", (_name, url, reason) => {
    const res = run(url);
    expect(res.status, res.stderr).toBe(1);
    expect(res.stderr).toContain("Refusing to run");
    expect(res.stderr).toContain(reason);
    expect(res.stdout).not.toContain("Seeding documentation");
  }, 90_000);
});

describe("texts of the guest password reset", () => {
  it("has every text in German and in English", () => {
    const de = guestResetStrings("de");
    const en = guestResetStrings("en");
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    for (const key of Object.keys(de) as (keyof typeof de)[]) {
      const a = de[key];
      const b = en[key];
      expect(typeof b, key).toBe(typeof a);
      if (typeof a === "string" && key !== "lang" && key !== "email") {
        expect(a.trim().length, key).toBeGreaterThan(0);
        expect(b, key).not.toBe(a);
      }
    }
  });

  it("addresses the guest formally in German", () => {
    const de = guestResetStrings("de");
    const all = Object.values(de)
      .map((v) => (typeof v === "function" ? (v as (x: never) => string)(5 as never) : String(v)))
      .join(" ");
    expect(all).toMatch(/\bSie\b/);
    expect(all).not.toMatch(/\b(du|dein|deine|dir|dich)\b/i);
  });

  it("names the waiting time in whole minutes", () => {
    expect(guestResetStrings("de").errTooMany(1)).toContain("einer Minute");
    expect(guestResetStrings("de").errTooMany(12)).toContain("12 Minuten");
    expect(guestResetStrings("en").errTooMany(1)).toContain("a minute");
    expect(guestResetStrings("en").errTooMany(12)).toContain("12 minutes");
  });

  it("picks the language like the rest of the guest account pages", () => {
    expect(guestAccountLang("en")).toBe("en");
    expect(guestAccountLang("en-GB")).toBe("en");
    expect(guestAccountLang("de")).toBe("de");
    expect(guestAccountLang(null)).toBe("de");
    expect(guestAccountLang("fr")).toBe("de");
    expect(guestAccountLangFromHeader("en-GB,en;q=0.9,de;q=0.8")).toBe("en");
    expect(guestAccountLangFromHeader("fr-FR,de;q=0.9,en;q=0.8")).toBe("de");
    expect(guestAccountLangFromHeader("fr-FR,en;q=0.9")).toBe("en");
    expect(guestAccountLangFromHeader("")).toBe("de");
    expect(guestAccountLangFromHeader(null)).toBe("de");
  });
});
