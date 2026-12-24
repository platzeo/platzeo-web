#!/usr/bin/env node
/**
 * Local environment tasks. Everything here targets the docker stack in
 * dev/docker-compose.yml and nothing else: the database URL is fixed in this
 * file and never read from .env, which points at the production tunnel.
 *
 *   node scripts/local.mjs up        start Postgres + Mailpit and wait until healthy
 *   node scripts/local.mjs down      stop the stack (data is kept)
 *   node scripts/local.mjs migrate   apply drizzle/*.sql with scripts/run-migrations.sh
 *   node scripts/local.mjs drift     compare the migrated database with lib/db/schema.ts
 *   node scripts/local.mjs seed      wipe the app tables and load the test world (lib/db/seed.ts);
 *                                    with --keep-others only the seed's own rows are replaced
 *   node scripts/local.mjs reset     drop the database, migrate from zero, seed
 *   node scripts/local.mjs fresh --db <name>   drop, migrate and seed one database
 *   node scripts/local.mjs testdb    recreate the empty, migrated platzeo_test database
 *   node scripts/local.mjs dev       next dev (webpack) on http://localhost:3000
 *   node scripts/local.mjs psql      interactive psql in the container
 *   node scripts/local.mjs staff-link <slug> [--user <email>] [--device <name|id>] [--minutes <n>]
 *                                    mint a staff-app login token and print the deep link
 *   node scripts/local.mjs check-world [--base <url>] [--skip-sweep]
 *                                    log in as every seeded user and load every booking page
 *
 * Add `--db platzeo_test` to migrate / drift / seed / psql / staff-link to
 * target the test database instead of platzeo_local. staff-link also takes
 * the copies platzeo_audit<anything>, s3_<name> and s4_<name>.
 */
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_TWO_FACTOR_KEY } from "./local-keys.mjs";

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const COMPOSE_FILE = join(WEB_DIR, "dev", "docker-compose.yml");
const DB_CONTAINER = "platzeo-local-db";
const DB_USER = "platzeo";
const DB_PASSWORD = "platzeo";
const HOST_PORT = 54329;
// Only these names are ever created, dropped or seeded.
const LOCAL_DATABASES = ["platzeo_local", "platzeo_test", "platzeo_audit"];
// platzeo_test_1 to _9: test runs next to each other (scripts/test-env.mjs).
const TEST_SLOT_DATABASE = /^platzeo_test_[1-9]$/;

const args = process.argv.slice(2);
const task = args[0];
const dbFlag = args.indexOf("--db");
const database = dbFlag >= 0 ? args[dbFlag + 1] : "platzeo_local";
// staff-link only adds a login token, so it may also use a copy of the audit
// world (platzeo_audit2, s3_<name>, s4_<name>) in the same local container.
const SCRATCH_DATABASE = /^(platzeo_audit[a-z0-9_]*|s[34]_[a-z0-9_]+)$/;
const scratchAllowed = task === "staff-link" && SCRATCH_DATABASE.test(database ?? "");
if (!LOCAL_DATABASES.includes(database) && !TEST_SLOT_DATABASE.test(database ?? "") && !scratchAllowed) {
  fail(`--db must be one of: ${LOCAL_DATABASES.join(", ")}, platzeo_test_1 to _9${task === "staff-link" ? ", platzeo_audit*, s3_*, s4_*" : ""}`);
}
// What a task passes on to its script: everything after the task name,
// without the --db flag that is handled here.
const taskArgs = args.slice(1).filter((_, i, rest) => rest[i] !== "--db" && rest[i - 1] !== "--db");

export function hostUrl(db) {
  return `postgres://${DB_USER}:${DB_PASSWORD}@127.0.0.1:${HOST_PORT}/${db}`;
}
function containerUrl(db) {
  return `postgres://${DB_USER}:${DB_PASSWORD}@localhost:5432/${db}`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(cmd, cmdArgs, options = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    stdio: "inherit",
    cwd: WEB_DIR,
    shell: process.platform === "win32" && (cmd === "npx" || cmd === "npm"),
    ...options,
    // Git Bash rewrites /app/... arguments into Windows paths without this.
    env: { ...process.env, MSYS_NO_PATHCONV: "1", ...(options.env ?? {}) },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function compose(...composeArgs) {
  run("docker", ["compose", "-f", COMPOSE_FILE, ...composeArgs]);
}

function psql(db, sql) {
  run("docker", [
    "exec", DB_CONTAINER, "psql", "-U", DB_USER, "-d", db, "-v", "ON_ERROR_STOP=1", "-q", "-c", sql,
  ]);
}

function waitHealthy() {
  for (let i = 0; i < 60; i++) {
    const res = spawnSync("docker", ["inspect", "-f", "{{.State.Health.Status}}", DB_CONTAINER], {
      encoding: "utf8",
    });
    if (res.stdout.trim() === "healthy") return;
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 1000)"]);
  }
  fail("The database container did not become healthy within 60 seconds.");
}

function up() {
  compose("up", "-d", "--quiet-pull", "db", "mail");
  waitHealthy();
}

function migrate(db) {
  // The unchanged production script, run with the container's psql. The files
  // are copied in: checkouts share the container and differ in migrations.
  const dir = `/tmp/migrate-${db}`;
  const quiet = { stdio: ["ignore", "ignore", "inherit"] };
  run("docker", ["exec", DB_CONTAINER, "sh", "-c", `rm -rf ${dir} && mkdir -p ${dir}/scripts`], quiet);
  run("docker", ["cp", "-q", join(WEB_DIR, "drizzle"), `${DB_CONTAINER}:${dir}/drizzle`], quiet);
  run("docker", ["cp", "-q", join(WEB_DIR, "scripts", "run-migrations.sh"), `${DB_CONTAINER}:${dir}/scripts/`], quiet);
  run("docker", [
    "exec", "-e", `DATABASE_URL=${containerUrl(db)}`, DB_CONTAINER,
    "bash", `${dir}/scripts/run-migrations.sh`,
  ], quiet);
  console.log(`Migrations applied to ${db}.`);
}

function recreate(db) {
  psql("postgres", `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  psql("postgres", `CREATE DATABASE ${db} OWNER ${DB_USER}`);
}

function drift(db) {
  run("npx", ["tsx", "scripts/check-schema-drift.ts"], { env: { DATABASE_URL: hostUrl(db) } });
}

function seed(db, seedArgs = []) {
  // The seed describes itself (every login, key and stable id) in LOGINS.md
  // next to the other full-pass notes, when that folder exists.
  const notesDir = join(WEB_DIR, "..", ".full-pass");
  const env = { DATABASE_URL: hostUrl(db), ALLOW_SEED: "1", TWO_FACTOR_KEY: LOCAL_TWO_FACTOR_KEY };
  if (existsSync(notesDir)) env.SEED_LOGINS_FILE = join(notesDir, "LOGINS.md");
  run("npx", ["tsx", "lib/db/seed.ts", ...seedArgs], { env });
}

switch (task) {
  case "up":
    up();
    break;
  case "down":
    compose("stop");
    break;
  case "migrate":
    migrate(database);
    break;
  case "drift":
    drift(database);
    break;
  case "seed":
    seed(database, taskArgs);
    break;
  case "reset":
    up();
    recreate("platzeo_local");
    migrate("platzeo_local");
    drift("platzeo_local");
    seed("platzeo_local");
    break;
  case "testdb": {
    const db = dbFlag >= 0 ? database : "platzeo_test";
    if (db !== "platzeo_test" && !TEST_SLOT_DATABASE.test(db)) fail("testdb only recreates platzeo_test and platzeo_test_1 to _9.");
    up();
    recreate(db);
    migrate(db);
    break;
  }
  case "fresh":
    // Drop, migrate from zero and seed the database named by --db.
    up();
    recreate(database);
    migrate(database);
    seed(database);
    break;
  case "psql":
    run("docker", ["exec", "-it", DB_CONTAINER, "psql", "-U", DB_USER, "-d", database]);
    break;
  case "staff-link":
    run(process.execPath, [join(WEB_DIR, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/staff-link.ts", ...taskArgs], {
      env: { DATABASE_URL: hostUrl(database) },
    });
    break;
  case "check-world":
    // The database is only asked which roles exist; everything else goes over HTTP.
    run(process.execPath, [join(WEB_DIR, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/check-world.ts", ...taskArgs], {
      env: { DATABASE_URL: hostUrl(database), TWO_FACTOR_KEY: LOCAL_TWO_FACTOR_KEY },
    });
    break;
  case "dev": {
    // `--hostname localhost` keeps proxy.ts rewrites for <slug>.localhost
    // internal, the same way production binds to localhost. Webpack, because
    // Turbopack breaks every route that imports sharp.
    const child = spawn("npx", ["next", "dev", "--webpack", "--hostname", "localhost", "--port", "3000"], {
      stdio: "inherit",
      cwd: WEB_DIR,
      shell: true,
      env: { ...process.env, DATABASE_URL: hostUrl("platzeo_local"), TWO_FACTOR_KEY: LOCAL_TWO_FACTOR_KEY },
    });
    child.on("exit", (code) => process.exit(code ?? 0));
    break;
  }
  default:
    fail(
      "Usage: node scripts/local.mjs <up|down|migrate|drift|seed|reset|testdb|dev|psql|staff-link|check-world> [--db platzeo_test]",
    );
}
