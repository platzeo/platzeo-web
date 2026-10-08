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
import { rateLimit as rateLimitInMemory } from "@/lib/security";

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

/** Deletes windows that ended more than an hour ago. Returns the row count. */
export async function pruneRateLimits(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const deleted = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, cutoff))
    .returning({ key: rateLimits.key });
  return deleted.length;
}
