/**
 * Locking a restaurant from the platform, and lifting the lock.
 *
 * A lock (`restaurants.status = 'suspended'`) closes the restaurant for its
 * team, its devices, its API keys and its guests. Both steps take a reason:
 * the one given for the lock is shown to the owner on the page they see
 * instead of the admin, and both land in the activity log.
 *
 * Lifting a lock gives the restaurant back the status it had before
 * (`statusAfterUnlock`): a restaurant that was still being set up returns
 * to setup and goes live through the first-steps guide like any other.
 *
 * The reason, the earlier status and the moment are kept on the restaurant
 * (`lock_reason`, `status_before_lock`, `locked_at`) for as long as the lock
 * lasts, also through the archive, and in the activity entry of the lock.
 * For a lock older than the columns (migration 0067) the entry is read; it
 * is kept for 24 months (lib/events/retention.ts), and without it the page
 * shows its general text and the facts decide the status.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { causeOf, logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";
import { change, recordEvent, type EventBy } from "@/lib/events";
import { loadSetupState, statusAfterUnlock } from "@/lib/organisation/setup";
import { LOCK_ACTION, loadLockInfo } from "./lock-info";

export { loadLockInfo, lockReasonFor, type LockInfo } from "./lock-info";

export const LOCK_REASON_MIN = 5;
export const LOCK_REASON_MAX = 500;

type RestaurantRow = typeof restaurants.$inferSelect;

export type LockResult =
  | { ok: true; restaurant: RestaurantRow; changed: boolean }
  | { ok: false; reason: "not_found" | "archived" };

/** Lock a restaurant. `reason` is shown to its owner; `by` is who locks it, for the activity entry. */
export async function lockRestaurant({
  by,
  restaurantId,
  reason,
}: {
  by: EventBy;
  restaurantId: string;
  reason: string;
}): Promise<LockResult> {
  return db.transaction(async (tx): Promise<LockResult> => {
    const [before] = await tx.select().from(restaurants).where(eq(restaurants.id, restaurantId)).for("update");
    if (!before) return { ok: false, reason: "not_found" };
    if (before.status === "archived") return { ok: false, reason: "archived" };
    if (before.status === "suspended") return { ok: true, restaurant: before, changed: false };

    const now = new Date();
    const [updated] = await tx
      .update(restaurants)
      .set({
        status: "suspended",
        lockReason: reason,
        statusBeforeLock: before.status,
        lockedAt: now,
        updatedAt: now,
      })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    await logStatusChange(tx, restaurantStatusChange(causeOf(by), updated, before.status, updated.status, now));
    await recordEvent(
      by,
      {
        action: LOCK_ACTION,
        restaurantId: updated.id,
        organisationId: updated.orgId,
        entity: { type: "restaurant", id: updated.id, label: updated.name },
        summary: `Restaurant gesperrt: ${updated.name}`,
        changes: [...change("status", before.status, updated.status), ...change("lockReason", null, reason)],
        meta: { lock: "locked", reason, statusBefore: before.status },
        // A lock closes the restaurant for everybody.
        reauthorize: { everyone: true },
      },
      tx,
    );
    return { ok: true, restaurant: updated, changed: true };
  });
}

/**
 * Lift a lock. The restaurant returns to the status it had; `note` is the
 * platform's remark for the activity log and may be empty.
 */
export async function unlockRestaurant({
  by,
  restaurantId,
  note,
}: {
  by: EventBy;
  restaurantId: string;
  note: string | null;
}): Promise<LockResult> {
  // Read before the transaction: both only look at committed rows.
  const [info, setup] = await Promise.all([loadLockInfo(restaurantId), loadSetupState(restaurantId)]);
  return db.transaction(async (tx): Promise<LockResult> => {
    const [before] = await tx.select().from(restaurants).where(eq(restaurants.id, restaurantId)).for("update");
    if (!before) return { ok: false, reason: "not_found" };
    if (before.status === "archived") return { ok: false, reason: "archived" };
    if (before.status !== "suspended") return { ok: true, restaurant: before, changed: false };

    const status = statusAfterUnlock(info?.statusBefore, setup ?? { hasHours: false, hasTables: false });
    const [updated] = await tx
      .update(restaurants)
      .set({ status, lockReason: null, statusBeforeLock: null, lockedAt: null, updatedAt: new Date() })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    await logStatusChange(tx, restaurantStatusChange(causeOf(by), updated, before.status, updated.status, updated.updatedAt));
    await recordEvent(
      by,
      {
        action: LOCK_ACTION,
        restaurantId: updated.id,
        organisationId: updated.orgId,
        entity: { type: "restaurant", id: updated.id, label: updated.name },
        summary: `Restaurant entsperrt: ${updated.name}`,
        changes: [
          ...change("status", before.status, updated.status),
          ...(note ? change("unlockNote", null, note) : []),
        ],
        meta: { lock: "unlocked", ...(note ? { reason: note } : {}) },
        // Lifting it opens the restaurant again.
        reauthorize: { everyone: true },
      },
      tx,
    );
    return { ok: true, restaurant: updated, changed: true };
  });
}
