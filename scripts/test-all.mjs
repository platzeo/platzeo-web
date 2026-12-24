#!/usr/bin/env node
/**
 * `npm test`: every check in order, with one summary at the end.
 *
 *   typecheck   tsc --noEmit
 *   lint        eslint; a warning fails the stage too
 *   unit        vitest, pure logic
 *   server      build and start the test server, migrate the test database
 *   api         vitest against the test server
 *   e2e         playwright against the test server
 *
 * The first three need no server and run at the same time where the machine
 * has the cores for it. A failing stage does not stop the later ones, except
 * that api and e2e are not run when the test server could not be built or
 * started.
 *
 *   npm test                        everything
 *   npm test -- --only unit,api     some stages
 *   npm test -- --no-build          reuse the last test build
 *   npm test -- --stop              stop the test server afterwards
 *   npm test -- --only e2e --width tablet,phone   the browser tests at some widths
 *   npm test -- --only api --shard 1/2            one half of the API tests, or of the browser tests
 *   npm test -- --only api --files "series import"  the files with these names
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { OUTPUT_DIR, WEB_DIR } from "./test-env.mjs";
import { acquireRunLock, ensureServer, releaseRunLock, stopServer } from "./test-server.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const onlyAt = args.indexOf("--only");
const only = onlyAt >= 0 ? new Set((args[onlyAt + 1] ?? "").split(",")) : null;
const wanted = (stage) => (only ? only.has(stage) : true);
const widthAt = args.indexOf("--width");
const widths = widthAt >= 0 ? (args[widthAt + 1] ?? "").split(",") : [];
if (widthAt >= 0 && !widths.every((w) => ["desktop", "tablet", "phone"].includes(w))) {
  console.error("--width must be desktop, tablet or phone.");
  process.exit(2);
}

const shardAt = args.indexOf("--shard");
const shard = shardAt >= 0 ? (args[shardAt + 1] ?? "") : null;
if (shard !== null && !/^[1-9]\d*\/[1-9]\d*$/.test(shard)) {
  console.error("--shard must look like 1/2.");
  process.exit(2);
}

const filesAt = args.indexOf("--files");
const files = filesAt >= 0 ? (args[filesAt + 1] ?? "").split(/[\s,]+/).filter(Boolean) : [];
if (!files.every((name) => /^[a-z0-9-]+$/.test(name))) {
  console.error('--files takes the names without folder and ending, like "series no-shows".');
  process.exit(2);
}

const bin = (...parts) => join(WEB_DIR, "node_modules", ...parts);
const KNOWN_BUG = /\[known bug: ([^\]]+)\]/;

const results = [];

function run(name, script, scriptArgs, env = {}) {
  const started = Date.now();
  console.log(`\n━━ ${name} ━━`);
  const res = spawnSync(process.execPath, [script, ...scriptArgs], {
    cwd: WEB_DIR,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  return { ok: res.status === 0, seconds: Math.round((Date.now() - started) / 1000) };
}

/** Like `run`, next to others: the output appears in one piece at the end. */
function runBeside(name, script, scriptArgs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...scriptArgs], { cwd: WEB_DIR, windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => {
      console.log(`\n━━ ${name} ━━\n${output.trimEnd()}`);
      resolve({ ok: code === 0, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function vitestCounts(file) {
  const report = readJson(file);
  if (!report) return null;
  const counts = { passed: 0, failed: 0, knownBugs: 0, skipped: 0, failures: [], bugs: {} };
  for (const suite of report.testResults ?? []) {
    // A file that could not be loaded has no assertions, only a message.
    if (suite.status === "failed" && (suite.assertionResults ?? []).length === 0) {
      counts.failed += 1;
      counts.failures.push(`${suite.name}: ${String(suite.message).split("\n")[0]}`);
    }
    for (const test of suite.assertionResults ?? []) {
      const bug = KNOWN_BUG.exec(test.fullName)?.[1];
      if (test.status === "failed") {
        counts.failed += 1;
        counts.failures.push(test.fullName);
      } else if (test.status === "passed" && bug) {
        counts.knownBugs += 1;
        counts.bugs[bug] = (counts.bugs[bug] ?? 0) + 1;
      } else if (test.status === "passed") {
        counts.passed += 1;
      } else {
        counts.skipped += 1;
      }
    }
  }
  return counts;
}

function playwrightCounts(file) {
  const report = readJson(file);
  if (!report) return null;
  const counts = { passed: 0, failed: 0, knownBugs: 0, skipped: 0, failures: [], bugs: {} };
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const label = `[${test.projectName}] ${spec.title}`;
        const bug =
          KNOWN_BUG.exec(spec.title)?.[1] ??
          test.annotations?.find((a) => a.type === "known bug")?.description;
        if (test.status === "skipped") counts.skipped += 1;
        else if (test.status === "unexpected" || test.status === "flaky") {
          counts.failed += 1;
          counts.failures.push(label);
        } else if (test.expectedStatus === "failed") {
          counts.knownBugs += 1;
          const id = bug ?? "unnamed";
          counts.bugs[id] = (counts.bugs[id] ?? 0) + 1;
        } else counts.passed += 1;
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  for (const error of report.errors ?? []) {
    counts.failed += 1;
    counts.failures.push(String(error.message ?? error).split("\n")[0]);
  }
  return counts;
}

function record(name, outcome, counts = null, note = "") {
  results.push({ name, ...outcome, counts, note });
}

mkdirSync(OUTPUT_DIR, { recursive: true });

const unitFile = join(OUTPUT_DIR, "unit-results.json");
rmSync(unitFile, { force: true });
// On two cores side by side takes longer than in a row.
const roomy = availableParallelism() >= 4;
const checks = [
  ["typecheck", bin("typescript", "bin", "tsc"), ["--noEmit"]],
  // The tree is free of warnings; `--max-warnings 0` keeps it that way.
  ["lint", bin("eslint", "bin", "eslint.js"), ["--max-warnings", "0", ...(roomy ? ["--concurrency", "auto"] : [])]],
  ["unit", bin("vitest", "vitest.mjs"), ["run", "--project", "unit", `--outputFile.json=${unitFile}`]],
].filter(([name]) => wanted(name));
const outcomes = roomy
  ? await Promise.all(checks.map((check) => runBeside(...check)))
  : checks.map((check) => run(...check));
checks.forEach(([name], i) => record(name, outcomes[i], name === "unit" ? vitestCounts(unitFile) : null));

let serverOk = true;
if (wanted("api") || wanted("e2e")) {
  console.log("\n━━ server ━━");
  const started = Date.now();
  try {
    await acquireRunLock("npm test (server)");
    await ensureServer({ noBuild: flag("--no-build") || process.env.TEST_NO_BUILD === "1" });
  } catch (err) {
    serverOk = false;
    console.error(err.message);
  } finally {
    releaseRunLock();
  }
  record("server", { ok: serverOk, seconds: Math.round((Date.now() - started) / 1000) });
}

// The server stage has just built; the suites reuse that build even if a
// file changes while they run.
const reuse = { TEST_NO_BUILD: "1" };

if (wanted("api")) {
  if (!serverOk) record("api", { ok: false, seconds: 0 }, null, "not run: no test server");
  else {
    const file = join(OUTPUT_DIR, "api-results.json");
    rmSync(file, { force: true });
    const outcome = run(
      "api",
      bin("vitest", "vitest.mjs"),
      ["run", "--project", "api", `--outputFile.json=${file}`, ...(shard ? [`--shard=${shard}`] : []), ...files.map((name) => `tests/api/${name}.api.test.ts`)],
      reuse,
    );
    record("api", outcome, vitestCounts(file));
  }
}

if (wanted("e2e")) {
  if (!serverOk) record("e2e", { ok: false, seconds: 0 }, null, "not run: no test server");
  else {
    const file = join(OUTPUT_DIR, "e2e-results.json");
    rmSync(file, { force: true });
    const outcome = run("e2e", bin("@playwright", "test", "cli.js"), ["test", ...widths.map((w) => `--project=${w}`), ...(shard ? [`--shard=${shard}`] : []), ...files.map((name) => `tests/e2e/${name}.spec.ts`)], reuse);
    record("e2e", outcome, playwrightCounts(file));
  }
}

if (flag("--stop")) await stopServer();

// ─── Summary ────────────────────────────────────────────────────────

const pad = (value, width) => String(value).padEnd(width);
console.log("\n━━ summary ━━");
console.log(
  pad("stage", 11) + pad("result", 8) + pad("passed", 8) + pad("failed", 8) + pad("known bugs", 12) + pad("skipped", 9) + "time",
);
for (const r of results) {
  const c = r.counts;
  console.log(
    pad(r.name, 11) +
      pad(r.ok ? "ok" : "FAILED", 8) +
      pad(c ? c.passed : "", 8) +
      pad(c ? c.failed : "", 8) +
      pad(c ? c.knownBugs : "", 12) +
      pad(c ? c.skipped : "", 9) +
      `${r.seconds} s` +
      (r.note ? `  (${r.note})` : ""),
  );
}

for (const r of results) {
  if (!r.counts?.failures.length) continue;
  console.log(`\nFailed in ${r.name}:`);
  for (const failure of r.counts.failures.slice(0, 40)) console.log(`  - ${failure}`);
  if (r.counts.failures.length > 40) console.log(`  … and ${r.counts.failures.length - 40} more`);
}

const bugs = {};
for (const r of results) {
  for (const [id, n] of Object.entries(r.counts?.bugs ?? {})) bugs[id] = (bugs[id] ?? 0) + n;
}
if (Object.keys(bugs).length > 0) {
  const list = Object.entries(bugs)
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([id, n]) => `${id} (${n})`)
    .join(", ");
  console.log(`\nKnown bugs still failing as expected: ${list}`);
}

process.exit(results.every((r) => r.ok) ? 0 : 1);
