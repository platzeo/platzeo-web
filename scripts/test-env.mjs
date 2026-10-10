/**
 * Fixed settings of the automated test environment. Imported by the test
 * server scripts and by the helpers in tests/helpers.
 *
 * Nothing here is read from an .env file: `.env` points at production. The
 * test server gets its whole configuration through its process environment
 * (see `testServerEnv`), and process env wins over every `.env*` file.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// The web/ folder. Found from the working directory, not from this file's
// own location: Playwright loads this module through a CommonJS transform
// and Vitest and Node load it as an ES module, and no way of asking a module
// for its path works in all three.
function findWebDir() {
  const isWebDir = (dir) =>
    existsSync(join(dir, "scripts", "test-env.mjs")) && existsSync(join(dir, "next.config.ts"));
  let dir = resolve(process.cwd());
  if (isWebDir(join(dir, "web"))) return join(dir, "web");
  for (;;) {
    if (isWebDir(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Run the test tooling from the web/ folder (or one below it).");
}

export const WEB_DIR = findWebDir();

// Not 3100: the staff app e2e tooling (staff/e2e/host-proxy.mjs) listens on
// 127.0.0.1:3100 and forwards to the dev server on 3000.
export const TEST_PORT = 3200;
/** Root host of the test server (marketing, /admin, /platform, /my). */
export const TEST_HOST = `localhost:${TEST_PORT}`;
export const TEST_ORIGIN = `http://${TEST_HOST}`;

export const TEST_DB_NAME = "platzeo_test";
export const TEST_DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/${TEST_DB_NAME}`;

export const MAILPIT_URL = "http://localhost:8025";
export const MAILPIT_SMTP_HOST = "127.0.0.1";
export const MAILPIT_SMTP_PORT = 1025;

/** Every address the tests create ends in this domain, so the shared Mailpit
 *  inbox can be searched and cleared without touching other agents' mail. */
export const TEST_MAIL_DOMAIN = "platzeo-test.example";

/** Build output, logs, reports and state of the test tooling. */
export const OUTPUT_DIR = join(WEB_DIR, "tests", ".output");
export const CACHE_DIR = join(WEB_DIR, "tests", ".cache");

/** Tenant host for a restaurant slug on the test server. */
export function tenantHost(slug) {
  return `${slug}.${TEST_HOST}`;
}

/** Tenant origin, usable in a browser (Node cannot resolve `*.localhost`). */
export function tenantOrigin(slug) {
  return `http://${tenantHost(slug)}`;
}

// Values the test server runs with. Secrets here are test-only constants.
const FIXED_ENV = {
  DATABASE_URL: TEST_DATABASE_URL,
  AUTH_SECRET: "test-only-auth-secret-0123456789abcdef0123456789abcdef",
  AUTH_URL: TEST_ORIGIN,
  AUTH_TRUST_HOST: "true",
  // Host-only, non-Secure login cookies: this production build runs on
  // http://localhost, where a browser drops cookies set for .platzeo.de.
  AUTH_COOKIE_DOMAIN: "host",
  NEXT_PUBLIC_APP_URL: TEST_ORIGIN,
  // The marketing site's demo link must lead to a restaurant the seed has.
  NEXT_PUBLIC_DEMO_SLUG: "alte-muehle",
  NEXT_PUBLIC_DEMO_NAME: "Alte Mühle",
  SMTP_HOST: MAILPIT_SMTP_HOST,
  SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SMTP_SECURE: "false",
  SMTP_USER: "test",
  SMTP_PASS: "test",
  SMTP_FROM: "noreply@platzeo-test.example",
  CRON_SECRET: "test-only-cron-secret",
  LOYALTY_SHORT_HASH_SECRET: "test-only-loyalty-secret",
  // No Stripe, Apple or Google calls: every credential is empty.
  STRIPE_SECRET_KEY: "",
  STRIPE_PUBLISHABLE_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  STRIPE_PRICE_STARTER: "",
  STRIPE_PRICE_PRO: "",
  STRIPE_PRICE_KETTE: "",
  APPLE_WALLET_CERT_DIR: "",
  APPLE_WALLET_PASS_TYPE_ID: "",
  APPLE_WALLET_TEAM_ID: "",
  APPLE_WALLET_KEY_PASSPHRASE: "",
  APPLE_WALLET_SIGNER_CERT: "",
  APPLE_WALLET_SIGNER_KEY: "",
  APPLE_WALLET_SIGNER_KEY_PASSPHRASE: "",
  APPLE_WALLET_WWDR_CERT: "",
  APPLE_APNS_HOST: "",
  APPLE_APNS_PORT: "",
  AUTH_GOOGLE_ID: "",
  AUTH_GOOGLE_SECRET: "",
  GOOGLE_WALLET_ISSUER_ID: "",
  GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "",
  GOOGLE_WALLET_SERVICE_ACCOUNT_KEY: "",
  // Push: no Firebase credentials. The fake transport records in
  // push_deliveries what would have been sent and sends nothing.
  FCM_PROJECT_ID: "",
  FCM_CLIENT_EMAIL: "",
  FCM_PRIVATE_KEY: "",
  PUSH_TRANSPORT: "fake",
  RESTAURANT_TIMEZONE: "",
  ALLOW_SEED: "",
  ALLOW_SEED_PROD: "",
  // Marks the test build. Nothing reads it yet. `next build` type-checks the
  // whole project, so a type error in any file (a seed script, a test) stops
  // the test server from being built. If that gets in the way,
  // next.config.ts can set `typescript.ignoreBuildErrors` when this is "1";
  // `npm run typecheck` stays the place where type errors are reported.
  PLATZEO_TEST_BUILD: "1",
  // The production box runs in UTC while restaurants are in Europe/Berlin.
  // Running the test server the same way exposes code that asks the process
  // for "today" instead of lib/dates.ts.
  TZ: "UTC",
};

/** Names (never values) of the variables defined in an .env file. */
function envFileKeys(file) {
  const path = join(WEB_DIR, file);
  if (!existsSync(path)) return [];
  const keys = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match) keys.push(match[1]);
  }
  return keys;
}

/**
 * Complete environment for `next build` / `next start` of the test server.
 *
 * Every variable that any `.env*` file defines is set here, to the test value
 * or to an empty string, so no value from those files can reach the server
 * even when someone adds a new key to them later.
 */
export function testServerEnv() {
  const env = { ...process.env };
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    for (const key of envFileKeys(file)) env[key] = "";
  }
  Object.assign(env, FIXED_ENV);
  // Set by a parent `next` process; would make the child skip env loading
  // decisions we rely on, and NODE_ENV must be chosen by `next` itself.
  delete env.__NEXT_PROCESSED_ENV;
  delete env.NODE_ENV;
  // Vitest marks its own process with VITEST, and a suite that finds no
  // server starts one from there. The app reads that marker to tell "my code
  // runs inside a test" (no listening connection, no timers); a server that
  // inherits it never drains its outboxes by itself.
  for (const key of Object.keys(env)) {
    if (key === "VITEST" || key.startsWith("VITEST_")) delete env[key];
  }
  return env;
}

/** Subset of the server environment that is compiled into the build. */
export function buildTimeEnv() {
  return { NEXT_PUBLIC_APP_URL: FIXED_ENV.NEXT_PUBLIC_APP_URL };
}
