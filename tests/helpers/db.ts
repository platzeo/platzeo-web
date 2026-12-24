/**
 * Direct access to the `platzeo_test` database for fixtures and assertions.
 *
 * The connection string is fixed. Never import `@/lib/db` in a test: it
 * connects to whatever DATABASE_URL the process happens to have.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/lib/db/schema";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { TEST_DATABASE_URL, TEST_DB_NAME } from "./env";

export { schema };

if (new URL(TEST_DATABASE_URL).pathname !== `/${TEST_DB_NAME}`) {
  throw new Error("Tests may only connect to the platzeo_test database.");
}

export const sql = postgres(TEST_DATABASE_URL, {
  max: 4,
  idle_timeout: 5,
  onnotice: () => {},
});

export const db = drizzle(sql, { schema });

/** Close the pool. Called once per test file by the API setup file. */
export async function closeDb(): Promise<void> {
  await sql.end({ timeout: 5 });
}

// Tables that survive a reset: the migration bookkeeping.
const KEEP_TABLES = new Set(["_migrations"]);

async function publicTables(): Promise<string[]> {
  const rows = await sql<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public' order by tablename`;
  return rows.map((r) => r.tablename).filter((t) => !KEEP_TABLES.has(t));
}

async function truncateAll(): Promise<void> {
  const [{ name }] = await sql<{ name: string }[]>`select current_database() as name`;
  if (name !== TEST_DB_NAME) throw new Error(`Refusing to truncate database "${name}".`);
  const tables = await publicTables();
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t}"`).join(", ");
  // The server may still be busy with what the last test asked for, and its
  // transaction and this one can wait for each other. Postgres ends one.
  for (let attempt = 1; ; attempt++) {
    try {
      await sql.unsafe(`truncate table ${list} restart identity cascade`);
      return;
    } catch (err) {
      if ((err as { code?: string }).code !== "40P01" || attempt >= 5) throw err;
    }
  }
}

export interface ResetOptions {
  /**
   * Load the seed world (lib/db/seed.ts) after emptying the database. The
   * first call runs the real seed and keeps a copy of the result; later calls
   * restore that copy, which takes milliseconds. See LOGINS.md in .full-pass
   * for the accounts the seed creates.
   */
  seed?: boolean;
}

/**
 * Put the test database into a known state: every table empty (migration
 * bookkeeping aside), or the seed world with `{ seed: true }`.
 *
 * Call it in `beforeAll` of an API test file. Browser tests share one reset
 * per run (tests/setup/e2e.global.ts) and isolate themselves with unique
 * slugs and addresses instead.
 */
export async function resetDb(options: ResetOptions = {}): Promise<void> {
  await truncateAll();
  if (options.seed) await loadSeed();
}

// ─── Snapshots ──────────────────────────────────────────────────────

function snapshotSchema(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Invalid snapshot name "${name}".`);
  return `test_snapshot_${name}`;
}

/**
 * Copy the current content of every table into a side schema called
 * `name`. `label` is stored with it, e.g. a fingerprint of what the data
 * was built from.
 */
export async function snapshotDb(name: string, label = ""): Promise<void> {
  const schemaName = snapshotSchema(name);
  const tables = await publicTables();
  await sql.unsafe(`drop schema if exists ${schemaName} cascade`);
  await sql.unsafe(`create schema ${schemaName}`);
  for (const table of tables) {
    await sql.unsafe(`create table ${schemaName}."${table}" as table "public"."${table}"`);
  }
  await sql.unsafe(`create table ${schemaName}._meta (label text not null)`);
  await sql.unsafe(`insert into ${schemaName}._meta (label) values ($1)`, [label]);
}

/** Label of the snapshot `name`, or null when there is no such snapshot. */
export async function snapshotLabel(name: string): Promise<string | null> {
  const schemaName = snapshotSchema(name);
  const [exists] = await sql.unsafe(`select to_regclass('${schemaName}._meta') is not null as ok`);
  if (!exists.ok) return null;
  const rows = await sql.unsafe(`select label from ${schemaName}._meta limit 1`);
  return (rows[0]?.label as string | undefined) ?? null;
}

/** Replace the content of every table with the snapshot `name`. */
export async function restoreSnapshot(name: string): Promise<void> {
  const schemaName = snapshotSchema(name);
  if ((await snapshotLabel(name)) === null) throw new Error(`There is no snapshot "${name}".`);
  const tables = await publicTables();
  await sql.begin(async (tx) => {
    // Foreign keys are not checked while the rows are copied back, so the
    // order of the tables does not matter. Needs the superuser the local
    // stack runs as.
    await tx.unsafe("set local session_replication_role = replica");
    const list = tables.map((t) => `"public"."${t}"`).join(", ");
    await tx.unsafe(`truncate table ${list} restart identity cascade`);
    for (const table of tables) {
      const [found] = await tx.unsafe(
        `select to_regclass('${schemaName}."${table}"') is not null as ok`,
      );
      if (found.ok) {
        await tx.unsafe(`insert into "public"."${table}" select * from ${schemaName}."${table}"`);
      }
    }
  });
}

/** Remove the snapshot `name`. */
export async function dropSnapshot(name: string): Promise<void> {
  await sql.unsafe(`drop schema if exists ${snapshotSchema(name)} cascade`);
}

// ─── Seed ───────────────────────────────────────────────────────────

/** Changes when the seed sources or the migrations change. */
function seedFingerprint(): string {
  const parts: string[] = [];
  const add = (path: string) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) add(join(path, name));
    } else {
      parts.push(`${path}|${stat.size}|${Math.floor(stat.mtimeMs)}`);
    }
  };
  add(join(WEB_DIR, "lib", "db", "seed.ts"));
  add(join(WEB_DIR, "lib", "db", "seed"));
  add(join(WEB_DIR, "lib", "db", "schema.ts"));
  add(join(WEB_DIR, "drizzle"));
  return `seed:${createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16)}`;
}

async function loadSeed(): Promise<void> {
  const label = seedFingerprint();
  if ((await snapshotLabel("seed")) === label) {
    await restoreSnapshot("seed");
    return;
  }
  // scripts/local.mjs is the one sanctioned way to run the seed: it pins the
  // database URL instead of reading .env.
  const res = spawnSync(
    process.execPath,
    [join(WEB_DIR, "scripts", "local.mjs"), "seed", "--db", TEST_DB_NAME],
    { cwd: WEB_DIR, encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(`The seed failed on ${TEST_DB_NAME}:\n${res.stdout}\n${res.stderr}`);
  }
  await snapshotDb("seed", label);
}
