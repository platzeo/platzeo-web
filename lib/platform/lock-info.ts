/**
 * Reading the platform's lock on a restaurant: when it was set, why, and
 * which status the restaurant had before. Kept apart from lock.ts (which
 * sets and lifts the lock) so the access overview can ask for the reason
 * without pulling in the event pipeline.
 *
 * The facts live on the restaurant (`lock_reason`, `status_before_lock`,
 * `locked_at`, since migration 0067). A lock set before that and not found in
 * the activity log by the migration has empty columns: for it the activity
 * entry of the lock (`audit_log.meta`) is read, as before. That entry is kept
 * for 24 months (lib/events/retention.ts); for a lock older than that there
 * is no reason on record.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, restaurants } from "@/lib/db/schema";

export const LOCK_ACTION = "platform.restaurant.status";

export type LockInfo = {
  /** What the platform wrote when it locked the restaurant. */
  reason: string | null;
  lockedAt: Date;
  /** The status the restaurant had before the lock. */
  statusBefore: string | null;
};

/** The current lock as the restaurant's columns hold it, else the newest lock entry; null when none is on record. */
export async function loadLockInfo(restaurantId: string): Promise<LockInfo | null> {
  const [own] = await db
    .select({
      lockReason: restaurants.lockReason,
      statusBeforeLock: restaurants.statusBeforeLock,
      lockedAt: restaurants.lockedAt,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  if (own?.lockedAt) {
    return {
      reason: own.lockReason?.trim() ? own.lockReason : null,
      lockedAt: own.lockedAt,
      statusBefore: own.statusBeforeLock,
    };
  }
  return loadLockInfoFromLog(restaurantId);
}

/** The entry of the newest lock in the activity log; null when none is on record. */
async function loadLockInfoFromLog(restaurantId: string): Promise<LockInfo | null> {
  const [row] = await db
    .select({ createdAt: auditLog.createdAt, meta: auditLog.meta })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.restaurantId, restaurantId),
        eq(auditLog.action, LOCK_ACTION),
        sql`${auditLog.meta} ->> 'lock' = 'locked'`,
      ),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(1);
  if (!row) return null;
  const meta = row.meta ?? {};
  return {
    reason: typeof meta.reason === "string" && meta.reason.trim() ? meta.reason : null,
    lockedAt: row.createdAt,
    statusBefore: typeof meta.statusBefore === "string" ? meta.statusBefore : null,
  };
}

/** The reason of the current lock for the owner's page; null when the restaurant is not locked. */
export async function lockReasonFor(restaurant: { id: string; status: string }): Promise<string | null> {
  if (restaurant.status !== "suspended") return null;
  return (await loadLockInfo(restaurant.id))?.reason ?? null;
}
