/**
 * The seed truncates every application table, so it may only ever touch the
 * local docker databases (dev/docker-compose.yml). There is deliberately no
 * override: production, the SSH tunnel on 15432 and any other host are refused.
 */

export const LOCAL_DB_HOSTS = ["127.0.0.1", "localhost"] as const;
export const LOCAL_DB_PORT = "54329";
// platzeo_local: dev server. platzeo_test: automated tests. platzeo_audit: a
// stable copy of the world for manual and scripted walkthroughs.
export const LOCAL_DB_NAMES = ["platzeo_local", "platzeo_test", "platzeo_audit"] as const;
// platzeo_test_1 to _9: test runs next to each other (scripts/test-env.mjs).
export const TEST_SLOT_DB_NAME = /^platzeo_test_[1-9]$/;
// Copies of the audit world that scripts may read and add login tokens to,
// but never seed: platzeo_audit2, s3_<agent>, s4_<agent> and so on.
export const SCRATCH_DB_NAME = /^(platzeo_audit[a-z0-9_]*|s[34]_[a-z0-9_]+)$/;

export type LocalDatabaseCheck =
  | { ok: true; database: string }
  | { ok: false; reason: string };

/** Pure check, exported so tests can exercise it without a database. */
export function checkLocalDatabaseUrl(
  databaseUrl: string | undefined,
  allowSeed: string | undefined,
  options: { allowScratch?: boolean } = {},
): LocalDatabaseCheck {
  if (allowSeed !== "1") {
    return { ok: false, reason: "set ALLOW_SEED=1 to confirm (the seed wipes and refills the database)" };
  }
  if (!databaseUrl) {
    return { ok: false, reason: "DATABASE_URL is not set" };
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a valid URL" };
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    return { ok: false, reason: `unexpected protocol ${url.protocol}` };
  }
  // Query parameters such as ?host= can redirect a libpq-style URL elsewhere.
  if (url.search) {
    return { ok: false, reason: "DATABASE_URL must not carry query parameters" };
  }

  const host = url.hostname.toLowerCase();
  if (!(LOCAL_DB_HOSTS as readonly string[]).includes(host)) {
    return { ok: false, reason: `host ${host} is not 127.0.0.1 or localhost` };
  }
  if (url.port !== LOCAL_DB_PORT) {
    return { ok: false, reason: `port ${url.port || "(default)"} is not ${LOCAL_DB_PORT}` };
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const known = (LOCAL_DB_NAMES as readonly string[]).includes(database) || TEST_SLOT_DB_NAME.test(database);
  if (!known && !(options.allowScratch && SCRATCH_DB_NAME.test(database))) {
    return { ok: false, reason: `database "${database}" is not one of ${LOCAL_DB_NAMES.join(", ")}` };
  }

  return { ok: true, database };
}

/** Exits the process unless DATABASE_URL points at a local seedable database. */
export function requireLocalDatabase(): { databaseUrl: string; database: string } {
  const databaseUrl = process.env.DATABASE_URL;
  const check = checkLocalDatabaseUrl(databaseUrl, process.env.ALLOW_SEED);
  if (!check.ok) {
    console.error(`Refusing to run: ${check.reason}.`);
    console.error(
      `This only runs against postgres://…@127.0.0.1:${LOCAL_DB_PORT}/{${LOCAL_DB_NAMES.join("|")}}. Use: node scripts/local.mjs seed`,
    );
    process.exit(1);
  }
  return { databaseUrl: databaseUrl!, database: check.database };
}
