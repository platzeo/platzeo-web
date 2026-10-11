/**
 * The moments of a visit that the reservation keeps (migration 0067):
 *
 *  - `seatedAt`: when the party sat down. Kept while it sits and after the
 *    visit is completed; a party taken back from "Am Tisch" to expected
 *    loses it. A completed visit that is opened again (completed back to
 *    seated) keeps the moment it first sat down: the party never left.
 *  - `completedAt`: when the visit was completed. Only a completed visit
 *    has one.
 *  - `declinedAt`: when the restaurant declined the request (cancelled out
 *    of `pending` by staff). Only a cancelled reservation has one; taking
 *    the "no" back clears it.
 *
 * Rows from before the columns have NULL where the activity log did not
 * say so for certain; every reader falls back to what it did before (the
 * reserved time, `updatedAt`, the activity log).
 *
 * Pure: the caller adds the result to its update.
 */

type Moments = {
  seatedAt: Date | null;
  completedAt: Date | null;
  declinedAt: Date | null;
};

/**
 * The moment columns for a status change made by the restaurant (staff,
 * the staff app, an integration), from `before` to `next`. Empty when the
 * status does not change.
 */
export function statusMoments(
  before: { status: string; seatedAt?: Date | null },
  next: string,
  now: Date = new Date(),
): Partial<Moments> {
  if (before.status === next) return {};
  const seatedBefore = before.seatedAt ?? null;
  return {
    seatedAt:
      next === "seated"
        ? before.status === "completed" && seatedBefore
          ? seatedBefore
          : now
        : next === "completed"
          ? seatedBefore
          : null,
    completedAt: next === "completed" ? now : null,
    // Cancelled out of a request by the restaurant: the request is declined.
    declinedAt: next === "cancelled" && before.status === "pending" ? now : null,
  };
}

/** The moment columns of a reservation that staff enter with `status` (a walk-in is entered seated). */
export function createdMoments(status: string, now: Date = new Date()): Partial<Moments> {
  return status === "seated" ? { seatedAt: now } : {};
}
