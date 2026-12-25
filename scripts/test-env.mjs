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
import { LOCAL_TWO_FACTOR_KEY } from "./local-keys.mjs";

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

/**
 * Several test runs next to each other on one machine: PLATZEO_TEST_SLOT=1 to
 * 9 gives a run its own port, database, helpdesk port and mail domain. Give
 * each checkout one slot and keep it, the addresses are part of the build.
 */
function readSlot() {
  const value = process.env.PLATZEO_TEST_SLOT ?? "";
  if (value === "" || value === "0") return 0;
  if (!/^[1-9]$/.test(value)) throw new Error(`PLATZEO_TEST_SLOT must be 1 to 9, not "${value}".`);
  return Number(value);
}
export const TEST_SLOT = readSlot();

// Not 3100: the staff app e2e tooling (staff/e2e/host-proxy.mjs) listens on
// 127.0.0.1:3100 and forwards to the dev server on 3000.
export const TEST_PORT = 3200 + 10 * TEST_SLOT;
/** Root host of the test server (marketing, /admin, /platform, /my). */
export const TEST_HOST = `localhost:${TEST_PORT}`;
export const TEST_ORIGIN = `http://${TEST_HOST}`;

export const TEST_DB_NAME = TEST_SLOT ? `platzeo_test_${TEST_SLOT}` : "platzeo_test";
export const TEST_DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/${TEST_DB_NAME}`;

export const MAILPIT_URL = "http://localhost:8025";
export const MAILPIT_SMTP_HOST = "127.0.0.1";
export const MAILPIT_SMTP_PORT = 1025;

// The helpdesk (Zammad): tests/helpers/fake-zammad.ts listens here when a
// test starts it; otherwise calls to it fail at once, which the app handles.
export const FAKE_ZAMMAD_PORT = 3291 + 10 * TEST_SLOT;
// Stripe for guest payments: tests/helpers/fake-stripe-connect.ts listens here
// when a test starts it; otherwise nobody answers.
export const FAKE_STRIPE_PORT = 3293 + 10 * TEST_SLOT;
export const TEST_CONNECT_WEBHOOK_SECRET = "whsec_test_only_connect";
export const FAKE_ZAMMAD_TOKEN = "test-only-zammad-token";

// Error reports: tests/helpers/fake-glitchtip.ts listens here when a test
// starts it; otherwise a report fails at once, which nobody notices.
export const FAKE_GLITCHTIP_PORT = 3292 + 10 * TEST_SLOT;

// The DNS server the app asks about restaurants' own names:
// tests/helpers/fake-dns.ts listens here when a test starts it; otherwise a
// check learns nothing and changes nothing.
export const FAKE_DNS_PORT = 3293 + 10 * TEST_SLOT;

// Brevo, Mailchimp and CleverReach: tests/helpers/fake-newsletter.ts listens
// here when a test starts it; otherwise a call fails at once and is repeated.
export const FAKE_NEWSLETTER_PORT = 3294 + 10 * TEST_SLOT;

export const CERTIFICATE_SECRET = "test-only-certificate-secret";

// Text messages: tests/helpers/fake-seven.ts listens here when a test starts
// it; otherwise a text fails at once and waits, which holds up no mail.
export const FAKE_SEVEN_PORT = 3295 + 10 * TEST_SLOT;
export const FAKE_SEVEN_SIGNING_KEY = "test-only-seven-signing-key";

/** Every address the tests create ends in this domain, so the shared Mailpit
 *  inbox can be searched and cleared without touching other agents' mail. */
export const TEST_MAIL_DOMAIN = TEST_SLOT ? `platzeo-test-${TEST_SLOT}.example` : "platzeo-test.example";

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
  TWO_FACTOR_KEY: LOCAL_TWO_FACTOR_KEY,
  AUTH_URL: TEST_ORIGIN,
  AUTH_TRUST_HOST: "true",
  // Host-only, non-Secure login cookies: this production build runs on
  // http://localhost, where a browser drops cookies set for .platzeo.de.
  AUTH_COOKIE_DOMAIN: "host",
  NEXT_PUBLIC_APP_URL: TEST_ORIGIN,
  // The marketing site's demo link must lead to a restaurant the seed has.
  NEXT_PUBLIC_DEMO_SLUG: "alte-muehle",
  SMTP_HOST: MAILPIT_SMTP_HOST,
  SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SMTP_SECURE: "false",
  SMTP_USER: "test",
  SMTP_PASS: "test",
  SMTP_FROM: `noreply@${TEST_MAIL_DOMAIN}`,
  CRON_SECRET: "test-only-cron-secret",
  MONITOR_SECRET: "test-only-monitor-secret",
  CERTIFICATE_SECRET,
  CUSTOM_DOMAIN_TARGET: "kunden.platzeo.de",
  CUSTOM_DOMAIN_DNS_SERVERS: `127.0.0.1:${FAKE_DNS_PORT}`,
  LOYALTY_SHORT_HASH_SECRET: "test-only-loyalty-secret",
  // No Stripe, Apple or Google calls: every credential is empty.
  STRIPE_SECRET_KEY: "",
  STRIPE_PUBLISHABLE_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  // Guest payments are on, against the stand-in on this machine. No key of
  // Stripe looks like these.
  STRIPE_CONNECT_SECRET_KEY: "sk_test_fake",
  STRIPE_CONNECT_PUBLISHABLE_KEY: "pk_test_fake",
  STRIPE_CONNECT_WEBHOOK_SECRET: TEST_CONNECT_WEBHOOK_SECRET,
  STRIPE_CONNECT_API_URL: `http://127.0.0.1:${FAKE_STRIPE_PORT}`,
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
  // No Telegram: the bot is never asked to write to a real chat.
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_BOT_USERNAME: "",
  TELEGRAM_WEBHOOK_SECRET: "",
  // Push: no Firebase credentials. The fake transport records in
  // push_deliveries what would have been sent and sends nothing.
  FCM_PROJECT_ID: "",
  FCM_CLIENT_EMAIL: "",
  FCM_PRIVATE_KEY: "",
  PUSH_TRANSPORT: "fake",
  // Single sign-on (/api/sso): a test-only RSA key. The helpdesk is the
  // fake one (FAKE_ZAMMAD_PORT).
  SSO_SIGNING_KEY: [
    "-----BEGIN PRIVATE KEY-----",
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDY574yIHsjO5tS",
    "TrlGnlKpox3znjFXr+fqHk4iD0O+XJIGki8oiB+vHLXEAda0E5Y9yXSzoxz6bbyY",
    "uJqa7wHfWPezZK1kagZSx1ISQhTvCGROfTwpfPcIlpCcrZDyhmSnq6GzCtjx758n",
    "b8bGJEdYP+wbsA24+a4+o37Nt9USVnsOR2TdJ+6Syli7UXcRvjGQ1RtFOsqFMZvM",
    "pkpRGeLEQndxfgtja9Pzf/W84nSrhlANj3mav/8P8PCDGOg2Siq65BaZdAAXkDeK",
    "fGtnhTkSG/l6cRxRaySVqyZjf16167awfG1DJiR9mnnRNmpn2rPGPMw1YY0Erp4K",
    "iJ00ZJVFAgMBAAECggEAB8ppFS//+ZUS6tr7giBpJoEpRVO1q36HYAFse9eHBB/F",
    "5JkHEG0KkEsBx1Nr6gYNvn84Ixn1I5SMnS1SQPAxOxuyXT3nkW9SdfzamIp0PzKo",
    "DFP+Ch0cMAbdFQI8mM1qxkVJS/Q+3w+6LHEyF0dRzbG8EgbZ3f6P0N2lTg/FMNZG",
    "i+P5LuHv4uEa+OpK4/R1CSlsaGbpGRy9g14bSTxE5OaY9uMu1wqQvQwaudenjN/H",
    "J5GgLhfELIEkjOZaF0/5DvdTZiG3YMlDxy81XwUVMnpFUgRTkaV6nYGOlPZI/wse",
    "kvVpjYOCqstDnVWyfUNnX79kjyzFRU1N4toSgGRc0QKBgQD9VQMaq9+Ukfh6cQ9F",
    "FSa0fReleScl8RyxASOD4q1Ib6jSoR1zWBanAHUsagdPbC/ucNg3pc8KEIDk6jSy",
    "cF5HECZEBfV55/eUQdUlm8zcZyFrvx758nQl1o9NQ1Tk3AW/Yi1U5Ww9Mi345+az",
    "LEn4yL1rVTvP8/EBeY9pORDxUQKBgQDbMIX/OL8Xfgr9ZpsRtHMOg8oMzeHCuB2D",
    "ZxJcNo3wtW3gJDPHwRTe+l0qbfCgkDTRdxMFDGSPyj/Qyt2q6VdmBoHJUYfpitXL",
    "4dFrDkYsQ+/aq/Yb9RYyiuyHusaGk3U17mEqVju8uGBleevoLTr6+dyMSeJ/Zwwz",
    "6wSaHZTHtQKBgFwQbg1eUuWCWuPcfKklc6h6IYLQUarXQg8Nk+OVGFZPxfGt/a7y",
    "X2EXqH2YlsmFTrH/roQirOhCcSU//CCw94Ip204zQC+qXm4xso11XnDmxd2LWm2J",
    "cC5kGDYC9zIox6nyuvi0W66tsslXNZ79xHA2O6hrFE6Rn49ipvydcYvRAoGAaMzn",
    "lKMmQu5CBOzVQf7ccFk09zBNPFPZ0KUskyiGb0vgECZfF6hK+V4Nw6azQaIRjwF2",
    "95f4UQPrxUHqALj2z9JWpdI0wMZf+M6s2ZoGlU2aVhyYXL+vcFUaSL9WAqxog3PJ",
    "w3tdrpsdhAdqcyWFKNDk0bLV+AJmRECff6ybIW0CgYEAn99clW77wyG7VcXsDpfA",
    "wfHekPDWJcuwVkqMshQTYAU1dGs//qnV5VBf5EaihBd4v2xzaargBXClZ5oZ5al1",
    "LCFnNzznFB7Gp8ydkMgJ3mJO1SbdyA+q916YeH1cHbdtRADfq38Jok33FUbYRdVg",
    "BGoSyEQlUKGCWZuZvhWSwGE=",
    "-----END PRIVATE KEY-----",
    "",
  ].join("\n"),
  SSO_ZAMMAD_REDIRECT_URI: "",
  ZAMMAD_API_URL: `http://127.0.0.1:${FAKE_ZAMMAD_PORT}`,
  ZAMMAD_API_TOKEN: FAKE_ZAMMAD_TOKEN,
  ZAMMAD_GROUP: "",
  SEVEN_API_KEY: "test-only-seven-key",
  SEVEN_SIGNING_KEY: FAKE_SEVEN_SIGNING_KEY,
  SEVEN_SENDER_NUMBER: "",
  SEVEN_SENDERS_AT: "",
  SEVEN_API_URL: `http://127.0.0.1:${FAKE_SEVEN_PORT}`,
  ERROR_REPORT_DSN: `http://test-only-key@127.0.0.1:${FAKE_GLITCHTIP_PORT}/7`,
  BREVO_API_URL: `http://127.0.0.1:${FAKE_NEWSLETTER_PORT}/brevo`,
  MAILCHIMP_API_URL: `http://127.0.0.1:${FAKE_NEWSLETTER_PORT}/mailchimp`,
  CLEVERREACH_API_URL: `http://127.0.0.1:${FAKE_NEWSLETTER_PORT}/cleverreach`,
  RESTAURANT_TIMEZONE: "",
  // 25 seconds in production, too long to wait for in a test.
  STREAM_HEARTBEAT_MS: "1000",
  ALLOW_SEED: "",
  ALLOW_SEED_PROD: "",
  // Marks the test build: next.config.ts then leaves type errors to
  // `npm run typecheck`.
  // lib/billing/trial.ts reads it too: trials end here without a Stripe key.
  PLATZEO_TEST_BUILD: "1",
  BILLING_STARTS_ON: "2020-01-01",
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
