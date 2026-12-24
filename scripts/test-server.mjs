#!/usr/bin/env node
/**
 * The dedicated server that API and browser tests run against.
 *
 *   node scripts/test-server.mjs start    build if the sources changed, then start (default)
 *   node scripts/test-server.mjs stop     stop the server this script started
 *   node scripts/test-server.mjs status   show whether it runs and whether the build is current
 *   node scripts/test-server.mjs build    force a rebuild without starting
 *   node scripts/test-server.mjs logs     print the end of the server log
 *
 * Flags: `--rebuild` forces a new build, `--no-build` reuses the last test
 * build even when sources changed (same as TEST_NO_BUILD=1).
 *
 * It is a production build (`next build --webpack` + `next start`) on
 * http://localhost:3200, connected to the `platzeo_test` database and to
 * Mailpit, with empty Stripe/Apple/Google credentials. The build lives in
 * `.next`, next to the dev server's `.next/dev`; Next 16 keeps the two apart,
 * so the dev server on port 3000 is not disturbed.
 *
 * Also exports `ensureServer`, `stopServer` and the run lock for the global
 * setups in tests/setup.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { basename, join, relative } from "node:path";
import postgres from "postgres";
import {
  CACHE_DIR,
  OUTPUT_DIR,
  TEST_DATABASE_URL,
  TEST_DB_NAME,
  TEST_ORIGIN,
  TEST_PORT,
  WEB_DIR,
  buildTimeEnv,
  testServerEnv,
} from "./test-env.mjs";

const NEXT_BIN = join(WEB_DIR, "node_modules", "next", "dist", "bin", "next");
const LOG_DIR = join(OUTPUT_DIR, "server");
const BUILD_LOG = join(LOG_DIR, "build.log");
const SERVER_LOG = join(LOG_DIR, "server.log");
const STAMP_FILE = join(CACHE_DIR, "build-stamp.json");
const PID_FILE = join(CACHE_DIR, "server.json");
const LOCK_FILE = join(CACHE_DIR, "run.lock");
const BUILD_ID_FILE = join(WEB_DIR, ".next", "BUILD_ID");

// Everything that ends up in the build. Test files are left out on purpose:
// editing a test must not trigger a rebuild.
const SOURCE_DIRS = ["app", "components", "lib", "public"];
const SOURCE_FILES = [
  "proxy.ts",
  "instrumentation.ts",
  "instrumentation-client.ts",
  "next.config.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "postcss.config.mjs",
];
const SKIP_DIRS = new Set(["node_modules", "uploads", ".git"]);

function log(message) {
  console.log(`[test-server] ${message}`);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

// ─── Build fingerprint ──────────────────────────────────────────────

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), out);
    } else if (entry.isFile()) {
      const path = join(dir, entry.name);
      const stat = statSync(path);
      out.push(`${relative(WEB_DIR, path)}|${stat.size}|${Math.floor(stat.mtimeMs)}`);
    }
  }
}

/** Hash over path, size and mtime of every file that goes into the build. */
export function sourceFingerprint() {
  const entries = [];
  for (const dir of SOURCE_DIRS) {
    const path = join(WEB_DIR, dir);
    if (existsSync(path)) walk(path, entries);
  }
  for (const file of SOURCE_FILES) {
    const path = join(WEB_DIR, file);
    if (!existsSync(path)) continue;
    const stat = statSync(path);
    entries.push(`${file}|${stat.size}|${Math.floor(stat.mtimeMs)}`);
  }
  entries.sort();
  entries.push(JSON.stringify(buildTimeEnv()));
  return createHash("sha256").update(entries.join("\n")).digest("hex");
}

function currentBuildId() {
  try {
    return readFileSync(BUILD_ID_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** True when `.next` holds a test build made from the current sources. */
export function buildIsCurrent() {
  const stamp = readJson(STAMP_FILE);
  const buildId = currentBuildId();
  return Boolean(
    stamp && buildId && stamp.buildId === buildId && stamp.fingerprint === sourceFingerprint(),
  );
}

/** True when `.next` holds a build made by this script (possibly outdated). */
function buildIsOurs() {
  const stamp = readJson(STAMP_FILE);
  const buildId = currentBuildId();
  return Boolean(stamp && buildId && stamp.buildId === buildId);
}

// ─── HTTP probes ────────────────────────────────────────────────────

function get(path, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const req = http.get(`${TEST_ORIGIN}${path}`, { timeout: timeoutMs }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (err) => resolve({ status: 0, error: err.code ?? err.message }));
  });
}

async function portAnswers() {
  const res = await get("/api/health", 3000);
  return res.status !== 0 || res.error === "timeout";
}

async function waitForHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await get("/api/health");
    if (last.status === 200) return;
    const state = readJson(PID_FILE);
    if (state && !isAlive(state.pid)) break;
    await sleep(500);
  }
  throw new Error(
    `The test server did not become healthy (last answer: ${JSON.stringify(last)}).\n` +
      tail(SERVER_LOG, 40),
  );
}

/**
 * Proves the running server reads the test database: a marker restaurant
 * written straight to `platzeo_test` must be visible through its HTTP API.
 */
async function verifyDatabase() {
  const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  const slug = `zz-probe-${Date.now().toString(36)}`;
  try {
    const [{ name }] = await sql`select current_database() as name`;
    if (name !== TEST_DB_NAME) throw new Error(`Connected to "${name}", expected ${TEST_DB_NAME}.`);
    await sql`insert into restaurants (slug, name) values (${slug}, 'Test server probe')`;
    const res = await get(`/api/booking/${slug}`);
    if (res.status !== 200) {
      throw new Error(
        `The server on ${TEST_ORIGIN} does not see rows written to ${TEST_DB_NAME} ` +
          `(GET /api/booking/${slug} answered ${res.status}). It is connected to another ` +
          "database; refusing to run tests against it.",
      );
    }
  } finally {
    await sql`delete from restaurants where slug = ${slug}`.catch(() => {});
    await sql.end({ timeout: 2 });
  }
}

// ─── Database ───────────────────────────────────────────────────────

/** Apply pending migrations to `platzeo_test`, creating it when missing. */
export async function prepareDatabase() {
  let exists = true;
  const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {}, connect_timeout: 5 });
  try {
    await sql`select 1`;
  } catch (err) {
    if (err.code === "3D000") exists = false;
    else {
      throw new Error(
        `Cannot reach the local Postgres (${err.code ?? err.message}). ` +
          "Start the stack with `node scripts/local.mjs up`.",
      );
    }
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
  const task = exists ? ["migrate", "--db", TEST_DB_NAME] : ["testdb", "--db", TEST_DB_NAME];
  const res = spawnSync(process.execPath, [join(WEB_DIR, "scripts", "local.mjs"), ...task], {
    cwd: WEB_DIR,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`scripts/local.mjs ${task.join(" ")} failed:\n${res.stdout}\n${res.stderr}`);
  }
}

// ─── Build, start, stop ─────────────────────────────────────────────

function tail(file, lines) {
  try {
    return readFileSync(file, "utf8").split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return "";
  }
}

function runBuild() {
  mkdirSync(LOG_DIR, { recursive: true });
  // Taken before the build: a file edited while it runs makes the next
  // check see a mismatch and rebuild.
  const fingerprint = sourceFingerprint();
  log(`building (next build --webpack), log: ${relative(WEB_DIR, BUILD_LOG)}`);
  const started = Date.now();
  const fd = openSync(BUILD_LOG, "w");
  const res = spawnSync(process.execPath, [NEXT_BIN, "build", "--webpack"], {
    cwd: WEB_DIR,
    env: testServerEnv(),
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  });
  closeSync(fd);
  if (res.status !== 0) {
    rmSync(STAMP_FILE, { force: true });
    throw new Error(`The test build failed (exit ${res.status}).\n${tail(BUILD_LOG, 60)}`);
  }
  writeJson(STAMP_FILE, {
    fingerprint,
    buildId: currentBuildId(),
    builtAt: new Date().toISOString(),
  });
  log(`build finished in ${Math.round((Date.now() - started) / 1000)} s`);
}

function startProcess() {
  mkdirSync(LOG_DIR, { recursive: true });
  const fd = openSync(SERVER_LOG, "w");
  // `--hostname localhost`: proxy.ts rewrites tenant hosts onto the bound
  // name; with any other bind Next treats them as external and answers 500.
  const child = spawn(
    process.execPath,
    [NEXT_BIN, "start", "--hostname", "localhost", "--port", String(TEST_PORT)],
    {
      cwd: WEB_DIR,
      env: testServerEnv(),
      detached: true,
      stdio: ["ignore", fd, fd],
      windowsHide: true,
    },
  );
  child.unref();
  closeSync(fd);
  writeJson(PID_FILE, {
    pid: child.pid,
    buildId: currentBuildId(),
    startedAt: new Date().toISOString(),
  });
  return child.pid;
}

/** Stop the server this script started. Never touches other processes. */
export async function stopServer() {
  const state = readJson(PID_FILE);
  if (!state || !isAlive(state.pid)) {
    rmSync(PID_FILE, { force: true });
    return false;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(state.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-state.pid, "SIGTERM");
    } catch {
      process.kill(state.pid, "SIGTERM");
    }
  }
  for (let i = 0; i < 50 && isAlive(state.pid); i++) await sleep(100);
  rmSync(PID_FILE, { force: true });
  return true;
}

async function runningState() {
  const state = readJson(PID_FILE);
  if (!state || !isAlive(state.pid)) return null;
  const res = await get("/api/health");
  return res.status === 200 ? state : null;
}

/**
 * Make sure a current test server answers on its port and return its
 * origin. Rebuilds when sources changed since the last test build.
 */
export async function ensureServer({ rebuild = false, noBuild = process.env.TEST_NO_BUILD === "1" } = {}) {
  await prepareDatabase();

  const current = !rebuild && buildIsCurrent();
  const reusable = current || (!rebuild && noBuild && buildIsOurs());
  const running = await runningState();

  if (running && reusable && running.buildId === currentBuildId()) {
    await verifyDatabase();
    log(`reusing the server on ${TEST_ORIGIN} (pid ${running.pid})`);
    return TEST_ORIGIN;
  }

  if (await stopServer()) log("stopped the previous test server");
  if (await portAnswers()) {
    throw new Error(
      `Port ${TEST_PORT} is in use by a process this script did not start. ` +
        "Stop it, or find out who owns it; it will not be killed from here.",
    );
  }

  if (!reusable) {
    if (noBuild) {
      throw new Error(
        "--no-build / TEST_NO_BUILD=1 was given, but .next holds no test build. " +
          "Run `node scripts/test-server.mjs start` once without it.",
      );
    }
    runBuild();
  } else if (!current) {
    log("sources changed since the last test build; reusing it because of --no-build");
  }

  const pid = startProcess();
  await waitForHealth();
  await verifyDatabase();
  log(`started on ${TEST_ORIGIN} (pid ${pid}), log: ${relative(WEB_DIR, SERVER_LOG)}`);
  return TEST_ORIGIN;
}

// ─── Run lock ───────────────────────────────────────────────────────

/**
 * One API or browser run at a time: they share one database and one server.
 * A second run waits for the first instead of corrupting its data.
 */
export async function acquireRunLock(label, waitMs = 20 * 60_000) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const deadline = Date.now() + waitMs;
  let announced = false;
  for (;;) {
    try {
      const fd = openSync(LOCK_FILE, "wx");
      writeFileSync(fd, JSON.stringify({ pid: process.pid, label, since: new Date().toISOString() }));
      closeSync(fd);
      return;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    const holder = readJson(LOCK_FILE);
    if (!holder || !isAlive(holder.pid) || holder.pid === process.pid) {
      rmSync(LOCK_FILE, { force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Another test run (${holder.label}, pid ${holder.pid}, since ${holder.since}) still holds ` +
          `${relative(WEB_DIR, LOCK_FILE)}.`,
      );
    }
    if (!announced) {
      log(`waiting for another test run to finish (${holder.label}, pid ${holder.pid})`);
      announced = true;
    }
    await sleep(2000);
  }
}

export function releaseRunLock() {
  const holder = readJson(LOCK_FILE);
  if (holder && holder.pid === process.pid) rmSync(LOCK_FILE, { force: true });
}

// ─── CLI ────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const task = args.find((a) => !a.startsWith("--")) ?? "start";
  const rebuild = args.includes("--rebuild");
  const noBuild = args.includes("--no-build") || process.env.TEST_NO_BUILD === "1";

  switch (task) {
    case "start":
      await ensureServer({ rebuild, noBuild });
      break;
    case "stop":
      log((await stopServer()) ? "stopped" : "not running");
      break;
    case "build":
      if (await stopServer()) log("stopped the running test server");
      await prepareDatabase();
      runBuild();
      break;
    case "status": {
      const running = await runningState();
      log(running ? `running on ${TEST_ORIGIN} (pid ${running.pid}, since ${running.startedAt})` : "not running");
      log(buildIsCurrent() ? "build is current" : buildIsOurs() ? "build is outdated" : "no test build in .next");
      break;
    }
    case "logs":
      console.log(tail(SERVER_LOG, 80));
      break;
    default:
      console.error("Usage: node scripts/test-server.mjs <start|stop|status|build|logs> [--rebuild] [--no-build]");
      process.exit(1);
  }
}

// Run as a command, not imported by a test setup.
if (process.argv[1] && basename(process.argv[1]) === "test-server.mjs") {
  main().catch((err) => {
    console.error(`[test-server] ${err.message}`);
    process.exit(1);
  });
}
