/**
 * Rate limiting that survives a restart and is right with more than one
 * process: the counters live in Postgres (table `rate_limits`, migration
 * 0049).
 *
 * One fixed window per key. A check is a single upsert that starts a new
 * window when the old one has ended and otherwise adds one, so two
 * processes can never both believe they were the tenth request.
 *
 * `rateLimitDb` is what routes use. `checkRateLimit` keeps the shape the
 * /api/v1 limiter always had (`allowed`, `remaining`, `resetAt`).
 *
 * If the database cannot be reached the check falls back to the counters in
 * this process (lib/security.ts), so a limit never turns into an outage and
 * never switches itself off either.
 *
 * Old windows are deleted by `pruneRateLimits`, called from the nightly cron.
 */
import { createHash } from "crypto";
import { lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { isClientAddressKnown, rateLimit as rateLimitInMemory } from "@/lib/security";

const MAX_KEY_LENGTH = 255;

/** Keys longer than the column (an e-mail address plus prefix) are hashed. */
function storedKey(key: string): string {
  if (key.length <= MAX_KEY_LENGTH) return key;
  return `sha256:${createHash("sha256").update(key).digest("hex")}`;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** End of the current window, epoch milliseconds. */
  resetAt: number;
}

/**
 * Counts one request against `key` and says whether it is within the limit.
 *
 * @param key - what is being limited, e.g. `api_v1:key:<id>`
 * @param maxRequests - requests allowed per window (default 60)
 * @param windowMs - window length in milliseconds (default one minute)
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number = 60,
  windowMs: number = 60_000,
): Promise<RateLimitResult> {
  const windowSeconds = Math.max(1, windowMs / 1000);
  try {
    const rows = await db.execute<{ count: number; reset_ms: string | number }>(sql`
      INSERT INTO rate_limits AS r ("key", "count", "reset_at")
      VALUES (${storedKey(key)}, 1, now() + make_interval(secs => ${windowSeconds}))
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN r."reset_at" <= now() THEN 1 ELSE r."count" + 1 END,
        "reset_at" = CASE
          WHEN r."reset_at" <= now() THEN now() + make_interval(secs => ${windowSeconds})
          ELSE r."reset_at"
        END
      RETURNING "count", floor(extract(epoch FROM "reset_at") * 1000) AS reset_ms
    `);
    const row = rows[0];
    const count = Number(row.count);
    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      resetAt: Number(row.reset_ms),
    };
  } catch (err) {
    console.error("[rate-limit] database check failed, counting in memory:", err);
    const local = rateLimitInMemory(key, maxRequests, windowMs);
    return {
      allowed: local.ok,
      remaining: 0,
      resetAt: Date.now() + (local.ok ? windowMs : local.retryAfter * 1000),
    };
  }
}

/**
 * The limiter for routes: `{ ok, retryAfter }` like the in-memory
 * `rateLimit` of lib/security.ts, but shared by every process.
 */
export async function rateLimitDb(
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ ok: boolean; retryAfter: number }> {
  const result = await checkRateLimit(key, limit, windowMs);
  if (result.allowed) return { ok: true, retryAfter: 0 };
  return {
    ok: false,
    retryAfter: Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000)),
  };
}

/**
 * Has `key` already used up its limit? Does not count a request. For limits
 * that should only count requests which get past validation: ask first,
 * count later with `rateLimitDb`.
 */
export async function rateLimitExceeded(
  key: string,
  limit: number,
): Promise<{ exceeded: boolean; retryAfter: number }> {
  try {
    const rows = await db.execute<{ count: number; retry: string | number }>(sql`
      SELECT "count", ceil(extract(epoch FROM "reset_at" - now())) AS retry
      FROM rate_limits
      WHERE "key" = ${storedKey(key)} AND "reset_at" > now()
    `);
    const row = rows[0];
    if (!row || Number(row.count) < limit) return { exceeded: false, retryAfter: 0 };
    return { exceeded: true, retryAfter: Math.max(1, Number(row.retry)) };
  } catch (err) {
    console.error("[rate-limit] database read failed:", err);
    return { exceeded: false, retryAfter: 0 };
  }
}

export type AccountAttemptLimits = {
  /** What one client address may try against one account: [attempts, window in ms]. */
  perAddress: readonly [number, number];
  /**
   * The ceiling for the account, whoever asks: [attempts, window in ms]. It
   * exists against guessing from many addresses at once.
   */
  ceiling: readonly [number, number];
  /** How much of the ceiling one address can use up within its window. */
  share: number;
};

/**
 * The limit for something that is done TO an account by whoever knows its
 * e-mail address: a login attempt, "send me a link".
 *
 * A limit per account alone lets anybody lock the owner of the address out,
 * or use up the mails meant for them, by asking often enough. So:
 *
 *  - one client address against one account is counted for itself
 *    (`perAddress`), and a request that is refused there counts nowhere else;
 *  - the ceiling per account is only fed by requests that got through, and
 *    by each address only up to `share`. One address can therefore never
 *    reach it; `ceiling / share` different addresses can.
 *
 * Without a usable client address (no proxy in front: development, the test
 * server) only the ceiling applies; counting everybody under one address
 * would let one person's typos lock out the rest.
 */
export async function accountAttemptLimit(
  scope: string,
  account: string,
  address: string,
  limits: AccountAttemptLimits,
): Promise<{ ok: boolean; retryAfter: number }> {
  const ceilingKey = `${scope}:account:${account}`;
  if (isClientAddressKnown(address)) {
    const pair = await rateLimitDb(`${scope}:pair:${address}:${account}`, limits.perAddress[0], limits.perAddress[1]);
    if (!pair.ok) return pair;
    const share = await rateLimitDb(`${scope}:share:${address}:${account}`, limits.share, limits.ceiling[1]);
    if (!share.ok) {
      // This address has put its part into the ceiling already: the request
      // is let through unless others have filled the rest.
      const full = await rateLimitExceeded(ceilingKey, limits.ceiling[0]);
      return { ok: !full.exceeded, retryAfter: full.retryAfter };
    }
  }
  return rateLimitDb(ceilingKey, limits.ceiling[0], limits.ceiling[1]);
}

/** Deletes windows that ended more than an hour ago. Returns the row count. */
export async function pruneRateLimits(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const deleted = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, cutoff))
    .returning({ key: rateLimits.key });
  return deleted.length;
}
