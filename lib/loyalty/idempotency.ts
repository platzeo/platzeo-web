/**
 * Idempotency for loyalty balance writes (stamp, points, redeem), stored in
 * Postgres (table `loyalty_idempotency_keys`, migration 0048) so that it
 * holds across restarts and across processes.
 *
 * `withIdempotency(cardId, key, fn)`:
 *
 *  - The first call claims the row (card, key), runs `fn` and stores what
 *    `fn` returned.
 *  - A retry with the same key gets that stored answer and `fn` does not run
 *    again. The answer went through JSON on the way, which is what the
 *    routes send to the client anyway.
 *  - A retry that arrives while the first call is still running waits for it
 *    (a few seconds) and then returns its answer.
 *  - If `fn` throws, the claim is released, so the same key can be retried.
 *  - If the first call never finished (the process died between the write
 *    and storing the answer), nobody can know whether the balance changed.
 *    The retry is then refused with 409 instead of writing a second time;
 *    staff look at the card and tap again, which sends a new key.
 *
 * Keys are kept for a day; the nightly cron calls `pruneIdempotencyKeys`.
 */
import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { loyaltyIdempotencyKeys } from "@/lib/db/schema";
import { LoyaltyWriteError } from "./write-guards";

/** How long a retry waits for a call that is still running. */
const WAIT_MS = 8_000;
const POLL_MS = 120;
/** A claim without an answer that is older than this belongs to a dead call. */
const STALE_CLAIM_MS = 30_000;
/** Keys older than this are deleted by the cron. */
export const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn` once per (cardId, key). Without a key `fn` runs unconditionally.
 */
export async function withIdempotency<T>(
  cardId: string,
  key: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!key) return fn();

  const row = and(
    eq(loyaltyIdempotencyKeys.cardId, cardId),
    eq(loyaltyIdempotencyKeys.key, key),
  );
  const waitUntil = Date.now() + WAIT_MS;

  for (;;) {
    const [claimed] = await db
      .insert(loyaltyIdempotencyKeys)
      .values({ cardId, key })
      .onConflictDoNothing()
      .returning({ key: loyaltyIdempotencyKeys.key });

    if (claimed) {
      let result: T;
      try {
        result = await fn();
      } catch (err) {
        // Nothing was written (the write transaction rolled back): let the
        // caller retry with the same key.
        await db.delete(loyaltyIdempotencyKeys).where(row).catch(() => undefined);
        throw err;
      }
      await db
        .update(loyaltyIdempotencyKeys)
        .set({
          response: sql`${JSON.stringify(result ?? null)}::jsonb`,
          completedAt: new Date(),
        })
        .where(row);
      return result;
    }

    const [existing] = await db
      .select({
        response: loyaltyIdempotencyKeys.response,
        completedAt: loyaltyIdempotencyKeys.completedAt,
        createdAt: loyaltyIdempotencyKeys.createdAt,
      })
      .from(loyaltyIdempotencyKeys)
      .where(row)
      .limit(1);

    // The first call failed and released its claim in the meantime: claim again.
    if (!existing) continue;

    if (existing.completedAt) return existing.response as T;

    const age = Date.now() - existing.createdAt.getTime();
    if (age > STALE_CLAIM_MS || Date.now() > waitUntil) {
      throw new LoyaltyWriteError(
        409,
        age > STALE_CLAIM_MS
          ? "Die vorige Anfrage wurde nicht abgeschlossen. Bitte prüfen Sie den Kartenstand, bevor Sie es erneut versuchen."
          : "Die vorige Anfrage läuft noch. Bitte prüfen Sie gleich den Kartenstand.",
      );
    }
    await sleep(POLL_MS);
  }
}

/** Deletes keys older than a day. Returns the row count. */
export async function pruneIdempotencyKeys(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - IDEMPOTENCY_RETENTION_MS);
  const deleted = await db
    .delete(loyaltyIdempotencyKeys)
    .where(lt(loyaltyIdempotencyKeys.createdAt, cutoff))
    .returning({ key: loyaltyIdempotencyKeys.key });
  return deleted.length;
}
