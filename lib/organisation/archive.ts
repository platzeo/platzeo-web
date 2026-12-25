/**
 * Archiving a restaurant: taking it out of service without deleting anything.
 *
 * An archived restaurant (`restaurants.status = 'archived'`)
 *  - frees its place in the plan (lib/billing/gate.ts: the restaurant limit
 *    does not count it, and a restaurant that was over the limit comes back);
 *  - takes no online booking of any kind: its booking page, embed, events and
 *    activities show the "not bookable online" panel (`bookingGate`);
 *  - is read-only in the admin for its owners and closed for staff and for
 *    staff-app devices (lib/permissions/tenant.ts);
 *  - keeps everything: reservations that lie ahead stay valid, their reminder
 *    mails go out and guests can still cancel through their links.
 *
 * Restoring puts back the status it had and needs a free place in the plan.
 *
 * Both run in one transaction that locks the organisation row first, so an
 * archive, a restore and "add a restaurant" cannot overtake each other.
 */
import { and, eq, gt, gte, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  organisations,
  reservations,
  resourceBookings,
  restaurants,
  staffDevices,
  userRestaurants,
  vouchers,
  waitlistEntries,
} from "@/lib/db/schema";
import {
  ARCHIVED_STATUS,
  RestaurantLimitError,
  applyRestaurantLimit,
  assertRestaurantLimit,
} from "@/lib/billing/gate";
import { resolveBillingState } from "@/lib/billing/state";
import { logStatusChange, restaurantStatusChange, type StatusCause } from "@/lib/billing/status-log";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { heldOn } from "@/lib/vouchers/ledger";
import { CLOSED } from "@/lib/vouchers/rules";

type RestaurantRow = typeof restaurants.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ArchiveResult =
  | { ok: true; restaurant: RestaurantRow; previousStatus: string; backOnline: string[] }
  | { ok: false; reason: "not_found" | "already_archived" | "locked" };

export type RestoreResult =
  | { ok: true; restaurant: RestaurantRow }
  | { ok: false; reason: "not_found" | "not_archived" }
  | { ok: false; reason: "limit"; limit: number; planName: string; message: string };

/** The plan's limit as `applyRestaurantLimit` takes it. */
async function limitOf(tx: Tx, orgId: string): Promise<{ limit: number | null; keep: string[] }> {
  const [org] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
  if (!org) return { limit: null, keep: [] };
  const state = resolveBillingState(org);
  return {
    limit: state.exempt ? null : state.plan.restaurantLimit,
    keep: org.pendingKeepRestaurants ?? [],
  };
}

/**
 * Archive a restaurant. A restaurant the platform has locked cannot be
 * archived by its organisation (restoring it would lift the lock);
 * `allowLocked` is for the platform itself.
 */
export async function archiveRestaurant(
  restaurantId: string,
  options: {
    /** Who archives it, for the billing status log. */
    cause: StatusCause;
    allowLocked?: boolean;
    inTransaction?: (tx: Tx, restaurant: RestaurantRow, previousStatus: string) => Promise<void>;
  },
): Promise<ArchiveResult> {
  return db.transaction(async (tx): Promise<ArchiveResult> => {
    const [current] = await tx.select().from(restaurants).where(eq(restaurants.id, restaurantId)).for("update");
    if (!current) return { ok: false, reason: "not_found" };
    if (current.status === ARCHIVED_STATUS) return { ok: false, reason: "already_archived" };
    if (current.status === "suspended" && !options.allowLocked) return { ok: false, reason: "locked" };

    const scope = current.orgId ? await limitOf(tx, current.orgId) : null;
    const [restaurant] = await tx
      .update(restaurants)
      .set({
        status: ARCHIVED_STATUS,
        archivedAt: new Date(),
        statusBeforeArchive: current.status,
        overPlanLimit: false,
        updatedAt: new Date(),
      })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    await logStatusChange(
      tx,
      restaurantStatusChange(options.cause, restaurant, current.status, restaurant.status, restaurant.archivedAt),
    );

    // The place is free: a restaurant that was offline because the plan was
    // full comes back online.
    let backOnline: string[] = [];
    if (current.orgId && scope) {
      const before = await tx
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(and(eq(restaurants.orgId, current.orgId), eq(restaurants.overPlanLimit, true)));
      const stillOver = new Set(await applyRestaurantLimit(tx, current.orgId, scope.limit, scope.keep));
      backOnline = before.map((r) => r.id).filter((id) => !stillOver.has(id));
    }
    await options.inTransaction?.(tx, restaurant, current.status);
    return { ok: true, restaurant, previousStatus: current.status, backOnline };
  });
}

/** Restore an archived restaurant, if the plan has a place for it. */
export async function restoreRestaurant(
  restaurantId: string,
  options: {
    /** Who restores it, for the billing status log. */
    cause: StatusCause;
    inTransaction?: (tx: Tx, restaurant: RestaurantRow) => Promise<void>;
  },
): Promise<RestoreResult> {
  try {
    return await db.transaction(async (tx): Promise<RestoreResult> => {
      const [current] = await tx.select().from(restaurants).where(eq(restaurants.id, restaurantId)).for("update");
      if (!current) return { ok: false, reason: "not_found" };
      if (current.status !== ARCHIVED_STATUS) return { ok: false, reason: "not_archived" };

      // Throws when the plan is full; locks the organisation row.
      if (current.orgId) await assertRestaurantLimit(tx, current.orgId);

      const back = current.statusBeforeArchive;
      const status = back === "active" || back === "trial" || back === "setup" || back === "suspended" ? back : "active";
      const [restaurant] = await tx
        .update(restaurants)
        .set({
          status,
          archivedAt: null,
          statusBeforeArchive: null,
          // A restaurant archived out of a lock gets the lock back with its
          // reason (lock_reason and the rest stay through the archive); any
          // other leaves no lock behind.
          ...(status === "suspended" ? {} : { lockReason: null, statusBeforeLock: null, lockedAt: null }),
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurantId))
        .returning();
      await logStatusChange(
        tx,
        restaurantStatusChange(options.cause, restaurant, current.status, restaurant.status, restaurant.updatedAt),
      );
      await options.inTransaction?.(tx, restaurant);
      return { ok: true, restaurant };
    });
  } catch (err) {
    if (err instanceof RestaurantLimitError) {
      return { ok: false, reason: "limit", limit: err.limit, planName: err.planName, message: err.message };
    }
    throw err;
  }
}

export type ArchiveImpact = {
  /**
   * Open and confirmed reservations that have not begun. One of today whose
   * time has passed is a party at its table or one that did not come: the
   * cancel option leaves it alone (`cancelBookingsAhead`), so it is not
   * counted here either. Nor is a table that was only offered to somebody on
   * the waitlist.
   */
  upcomingReservations: number;
  /** Guests on the waitlist. It closes with the archive, and they are told (`closeWaitlists`). */
  waiting: number;
  /** Sign-ups for events that have not ended. */
  upcomingEventSignups: number;
  /** Activity bookings that have not ended. */
  upcomingActivityBookings: number;
  /** People who lose their access to the admin (everybody who is not an owner). */
  staffClosedOut: number;
  /** Paired staff-app devices; all of them stop working. */
  devices: number;
  /** What is left on the vouchers sold here, in cents, and whether another restaurant of the organisation still takes them. */
  openVouchers: number;
  vouchersCountElsewhere: boolean;
};

/** What archiving a restaurant touches, for the question before it is done. */
export async function archiveImpact(restaurantId: string, now: Date = new Date()): Promise<ArchiveImpact> {
  const today = dateStrInTz(now);
  const minute = minuteOfDayInTz(now);
  const clock = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00`;
  const count = sql<number>`count(*)::int`;
  const sister = alias(restaurants, "sister");
  // An offer whose guest is paying already is a booking.
  const taken = eq(reservations.waitingFor, "payment");
  const [[r], [w], [s], [b], [staff], [devices], held, [elsewhere]] = await Promise.all([
    db
      .select({ n: count })
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          or(gt(reservations.date, today), and(eq(reservations.date, today), gt(reservations.time, clock))),
          inArray(reservations.status, ["pending", "confirmed"]),
          or(isNull(reservations.offeredUntil), taken),
        ),
      ),
    db
      .select({ n: count })
      .from(waitlistEntries)
      .leftJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
      .where(
        and(
          eq(waitlistEntries.restaurantId, restaurantId),
          ne(waitlistEntries.status, "booked"),
          gte(waitlistEntries.date, today),
          sql`${taken} IS NOT TRUE`,
        ),
      ),
    db
      .select({ n: count })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(
        and(
          eq(events.restaurantId, restaurantId),
          gte(events.endsAt, now),
          inArray(eventSignups.status, ["pending", "confirmed"]),
        ),
      ),
    db
      .select({ n: count })
      .from(resourceBookings)
      .where(
        and(
          eq(resourceBookings.restaurantId, restaurantId),
          gt(resourceBookings.endsAt, now),
          inArray(resourceBookings.status, ["pending", "confirmed"]),
        ),
      ),
    db
      .select({ n: count })
      .from(userRestaurants)
      .where(
        and(
          eq(userRestaurants.restaurantId, restaurantId),
          sql`NOT (${userRestaurants.role} = 'restaurant_owner' AND ${userRestaurants.customRoleId} IS NULL)`,
        ),
      ),
    db.select({ n: count }).from(staffDevices).where(eq(staffDevices.restaurantId, restaurantId)),
    heldOn(db, eq(vouchers.restaurantId, restaurantId)),
    db
      .select({ n: count })
      .from(restaurants)
      .innerJoin(sister, and(eq(sister.orgId, restaurants.orgId), ne(sister.id, restaurants.id)))
      .where(and(eq(restaurants.id, restaurantId), notInArray(sister.status, [...CLOSED]))),
  ]);
  return {
    upcomingReservations: r?.n ?? 0,
    waiting: w?.n ?? 0,
    upcomingEventSignups: s?.n ?? 0,
    upcomingActivityBookings: b?.n ?? 0,
    staffClosedOut: staff?.n ?? 0,
    devices: devices?.n ?? 0,
    openVouchers: held.cents,
    vouchersCountElsewhere: (elsewhere?.n ?? 0) > 0,
  };
}
