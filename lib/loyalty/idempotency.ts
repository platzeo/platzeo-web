/**
 * Short-lived, in-memory idempotency guard for loyalty balance writes.
 *
 * `loyalty_transactions` has no metadata/idempotency column, so keys are NOT
 * persisted. Instead the in-flight promise / last result for
 * `(cardId, key)` is remembered for IDEMPOTENCY_TTL_MS in process memory:
 *
 *  - a retry with the same key while the first call is still running gets
 *    the same promise (no double write);
 *  - a retry within the TTL after completion gets the cached result.
 *
 * This covers the realistic failure mode (double-tap / client retry within
 * seconds) but not process restarts or multiple instances. Persisting the
 * key needs a schema change (a nullable `idempotency_key` on
 * loyalty_transactions with a unique index on (card_id, idempotency_key)).
 */
const IDEMPOTENCY_TTL_MS = 60_000;

interface Entry {
  expiresAt: number;
  promise: Promise<unknown>;
}

const entries = new Map<string, Entry>();

function sweep(now: number) {
  if (entries.size < 256) return;
  for (const [k, v] of entries) {
    if (v.expiresAt <= now) entries.delete(k);
  }
}

/**
 * Run `fn` once per (cardId, key) within the TTL. Without a key `fn` runs
 * unconditionally. Rejections are not cached so a failed write can be
 * retried with the same key.
 */
export async function withIdempotency<T>(
  cardId: string,
  key: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!key) return fn();

  const now = Date.now();
  sweep(now);
  const mapKey = `${cardId}:${key}`;
  const existing = entries.get(mapKey);
  if (existing && existing.expiresAt > now) {
    return existing.promise as Promise<T>;
  }

  const promise = fn();
  entries.set(mapKey, { expiresAt: now + IDEMPOTENCY_TTL_MS, promise });
  promise.catch(() => {
    if (entries.get(mapKey)?.promise === promise) entries.delete(mapKey);
  });
  return promise;
}
