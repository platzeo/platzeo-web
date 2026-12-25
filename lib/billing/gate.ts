/**
 * The decisions that depend on billing: may a guest book online, may staff
 * enter a reservation, is the loyalty add-on usable, may another restaurant
 * be added. Routes ask here instead of reading status columns themselves.
 *
 * Guests never learn why booking is closed. Every closed state looks the
 * same to them: the "not bookable online" panel with the phone number.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import {
  LOYALTY_REDEEM_GRACE_DAYS,
  STAFF_ENTRY_GRACE_DAYS,
  type AddonId,
} from "./plans";
import { isMetered, loadUsage, quotaStatus, type UsageSnapshot } from "./quota";
import {
  loadBillingStateForRestaurant,
  orphanBillingState,
  resolveBillingState,
  type BillingState,
  type DbOrTx,
  type Tx,
} from "./state";
import { addDays, billingPeriodFor } from "./time";

// ── Online booking ───────────────────────────────────────────────────

export type GateClosedReason =
  /** Taken out of service by the organisation's owner (`restaurants.status = 'archived'`). */
  | "archived"
  /** Still being set up: it has not gone live yet (`restaurants.status = 'setup'`). */
  | "setup"
  /** The restaurant switched its booking page off itself. */
  | "restaurant_off"
  /** Locked by a platform admin (`restaurants.status = 'suspended'`). */
  | "platform_lock"
  /** Trial over without a subscription, 14 days past due, or subscription ended. */
  | "paused"
  /** The plan allows fewer restaurants and this one is not among those kept online. */
  | "over_plan_limit"
  /** Third month in a row above the limit, and quota, pack credits and grace are used up. */
  | "quota";

export type BookingGate = { open: true } | { open: false; reason: GateClosedReason };

/** What a guest-facing path needs to know about the restaurant row. */
export interface GateRestaurant {
  bookingPageActive: boolean | null;
  status: string;
  overPlanLimit: boolean;
}

/**
 * `restaurants.status` of a restaurant its organisation archived
 * (lib/organisation/archive.ts). It keeps its data, takes no bookings and
 * does not count against the plan's restaurant limit.
 */
export const ARCHIVED_STATUS = "archived";

/** SQL condition: restaurants that count against the plan's restaurant limit. */
export const countsAgainstPlan = ne(restaurants.status, ARCHIVED_STATUS);

const OPEN: BookingGate = { open: true };
const closed = (reason: GateClosedReason): BookingGate => ({ open: false, reason });

/**
 * May a guest book online right now? Pure and read-only: use it for page
 * render, availability, slots, event and resource routes. The write path
 * additionally calls `consumeReservationQuota`, which is authoritative under
 * concurrency.
 *
 * `kind: "extra"` is for event signups and resource bookings. They follow
 * every pause state but not the reservation quota, because they are not
 * counted against it (decision B3). They also ignore the restaurant's own
 * booking-page switch, as they always did: that switch is about table
 * reservations.
 */
export function bookingGate(
  restaurant: GateRestaurant,
  state: BillingState,
  usage: UsageSnapshot | null,
  kind: "table" | "extra" = "table",
): BookingGate {
  // Before everything else, for both kinds and also for exempt organisations:
  // an archived restaurant takes no booking of any sort.
  if (restaurant.status === ARCHIVED_STATUS) return closed("archived");
  // A restaurant in setup offers nothing to guests yet, whatever its switch
  // says (`restaurantIsLive` in lib/availability.ts is the guest side of
  // this rule; here the overviews learn the same answer).
  if (restaurant.status === "setup") return closed("setup");
  if (kind === "table" && restaurant.bookingPageActive === false) return closed("restaurant_off");
  if (restaurant.status === "suspended") return closed("platform_lock");
  if (state.exempt) return OPEN;
  if (!state.serviceActive) return closed("paused");
  if (restaurant.overPlanLimit) return closed("over_plan_limit");
  if (kind === "table" && isMetered(state) && quotaStatus(state, usage).phase === "stopped") {
    return closed("quota");
  }
  return OPEN;
}

export interface LoadedGate {
  /** Table reservations. */
  table: BookingGate;
  /** Event signups and resource bookings. */
  extras: BookingGate;
  state: BillingState;
}

/** Loads billing state and usage for a restaurant and evaluates both gates. */
export async function loadBookingGate(
  restaurant: GateRestaurant & { id: string },
  now: Date = new Date(),
  conn: DbOrTx = db,
): Promise<LoadedGate> {
  const state =
    (await loadBillingStateForRestaurant(restaurant.id, now, conn)) ?? orphanBillingState();
  const usage =
    state.orgId && isMetered(state)
      ? await loadUsage(state.orgId, billingPeriodFor(now), conn)
      : null;
  return {
    table: bookingGate(restaurant, state, usage, "table"),
    extras: bookingGate(restaurant, state, usage, "extra"),
    state,
  };
}

// ── Admin and staff app while paused (decision B8) ───────────────────

export interface TenantAccess {
  /**
   * `full`: nothing is restricted.
   * `paused`: online booking is closed. The admin and the staff app stay
   * usable: everything is readable, existing reservations can be confirmed,
   * seated and cancelled, settings can be changed, billing can be opened.
   */
  level: "full" | "paused";
  /** Staff may enter new phone and walk-in reservations. */
  staffCreate: boolean;
  /** While paused: until when staff may still enter reservations. */
  staffCreateUntil: Date | null;
}

export function tenantAccess(state: BillingState, now: Date = new Date()): TenantAccess {
  if (state.serviceActive) return { level: "full", staffCreate: true, staffCreateUntil: null };
  const until = addDays(state.pausedAt ?? now, STAFF_ENTRY_GRACE_DAYS);
  return {
    level: "paused",
    staffCreate: now.getTime() < until.getTime(),
    staffCreateUntil: until,
  };
}

/**
 * Staff-entered reservations (phone, walk-in) are never counted and never
 * blocked by the quota. They are only refused once the organisation has been
 * paused for more than 7 days.
 */
export function staffMayCreate(state: BillingState, now: Date = new Date()): boolean {
  return tenantAccess(state, now).staffCreate;
}

/**
 * For `POST /api/admin/reservations` (and the staff app's create call):
 * returns a 403 response when the organisation has been paused for more than
 * 7 days, otherwise null. Existing reservations stay manageable, so do NOT
 * call this in update, confirm, seat or cancel routes.
 */
export async function staffCreateBlockedResponse(
  restaurantId: string,
  now: Date = new Date(),
): Promise<Response | null> {
  const state = await loadBillingStateForRestaurant(restaurantId, now);
  if (!state || staffMayCreate(state, now)) return null;
  return Response.json(
    {
      error:
        "Das Abonnement ist pausiert. Neue Reservierungen können erst wieder angelegt werden, wenn ein Tarif aktiv ist.",
      code: "BILLING_PAUSED",
    },
    { status: 403 },
  );
}

/**
 * The only tenant state that locks users out of the admin and the staff app:
 * a lock set by a platform admin. Billing states never do (decision B8), so
 * `requireRestaurantAuth` should reject on this and on nothing else.
 */
export function tenantLockout(restaurant: { status: string }): "platform_lock" | null {
  return restaurant.status === "suspended" ? "platform_lock" : null;
}

// ── Loyalty add-on (decision B13) ────────────────────────────────────

export type LoyaltyAccess =
  /** Everything: issue cards, public signup, stamps and points, redeem. */
  | "full"
  /** Frozen, but rewards already earned can still be redeemed (90 days). */
  | "redeem_only"
  /** Frozen. Cards and wallet passes stay visible, nothing changes. */
  | "frozen";

/** Is the add-on usable? The trial and exempt organisations include loyalty. */
export function hasAddon(state: BillingState, addon: AddonId): boolean {
  if (addon !== "loyalty") return false;
  if (state.exempt) return true;
  if (!state.serviceActive) return false;
  if (state.status === "trialing") return true;
  return state.addonLoyalty;
}

export function loyaltyAccess(state: BillingState, now: Date = new Date()): LoyaltyAccess {
  if (hasAddon(state, "loyalty")) return "full";
  // When did loyalty stop being available? The add-on ending, else the pause,
  // else the end of the trial that included it.
  const trialEnd =
    state.trialEndsAt && state.trialEndsAt.getTime() <= now.getTime() ? state.trialEndsAt : null;
  const endedAt = state.addonLoyaltyEndedAt ?? state.pausedAt ?? trialEnd;
  if (!endedAt) return "frozen";
  return now.getTime() < addDays(endedAt, LOYALTY_REDEEM_GRACE_DAYS).getTime()
    ? "redeem_only"
    : "frozen";
}

export type LoyaltyAction =
  /** Create or change the programme, issue a card, public signup, add stamps or points. */
  | "write"
  /** Redeem a reward that was already earned. */
  | "redeem";

/**
 * For loyalty write routes: a 403 response when the action is not available,
 * otherwise null. Read routes and wallet pass endpoints need no check.
 */
export async function loyaltyBlockedResponse(
  restaurantId: string,
  action: LoyaltyAction,
  now: Date = new Date(),
): Promise<Response | null> {
  const state = await loadBillingStateForRestaurant(restaurantId, now);
  if (!state) return null;
  const access = loyaltyAccess(state, now);
  if (access === "full") return null;
  if (action === "redeem" && access === "redeem_only") return null;
  return Response.json(
    {
      error:
        "Das Treueprogramm ist nicht gebucht. Bestehende Karten bleiben sichtbar; neue Karten, Stempel und Punkte sind erst wieder mit dem Zusatzmodul möglich.",
      code: "LOYALTY_ADDON_REQUIRED",
    },
    { status: 403 },
  );
}

// ── Restaurant limit (decision B12) ──────────────────────────────────

export class RestaurantLimitError extends Error {
  readonly code = "RESTAURANT_LIMIT_REACHED";
  constructor(
    readonly limit: number,
    readonly planName: string,
  ) {
    super(
      `Der Tarif ${planName} umfasst ${limit} ${limit === 1 ? "Restaurant" : "Restaurants"}. Für ein weiteres Restaurant ist ein höherer Tarif nötig.`,
    );
    this.name = "RestaurantLimitError";
  }
}

/**
 * Call inside the transaction that inserts a restaurant for `orgId`, before
 * the insert. Locks the organisation row, so two concurrent inserts cannot
 * both pass. Throws `RestaurantLimitError` when the plan is full. Exempt
 * organisations have no limit.
 */
export async function assertRestaurantLimit(
  tx: Tx,
  orgId: string,
  now: Date = new Date(),
): Promise<void> {
  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .for("update");
  if (!org) return;
  const state = resolveBillingState(org, now);
  if (state.exempt) return;
  // An archived restaurant has given its place back.
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(restaurants)
    .where(and(eq(restaurants.orgId, orgId), countsAgainstPlan));
  if (n >= state.plan.restaurantLimit) {
    throw new RestaurantLimitError(state.plan.restaurantLimit, state.plan.name);
  }
}

/**
 * Bring `restaurants.over_plan_limit` in line with a restaurant limit: the
 * first `limit` restaurants stay online, the others are marked. Order: the
 * ones the owner chose to keep, then oldest first. Nothing is deleted; with a
 * higher limit the flag clears again. Returns the ids now over the limit.
 * Archived restaurants take no place: they are left out of the order and
 * never carry the flag.
 */
export async function applyRestaurantLimit(
  tx: Tx,
  orgId: string,
  limit: number | null,
  keepIds: readonly string[] = [],
): Promise<string[]> {
  const all = await tx
    .select({ id: restaurants.id, over: restaurants.overPlanLimit, status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.orgId, orgId))
    .orderBy(asc(restaurants.createdAt), asc(restaurants.id));
  const archived = all.filter((r) => r.status === ARCHIVED_STATUS);
  const rows = all.filter((r) => r.status !== ARCHIVED_STATUS);
  const keep = new Set(keepIds);
  const ordered = [...rows.filter((r) => keep.has(r.id)), ...rows.filter((r) => !keep.has(r.id))];
  const overIds: string[] = [];
  // Archived last, and never over the limit (`i` is only read for the others).
  for (const [i, r] of [...ordered, ...archived].entries()) {
    const over = r.status !== ARCHIVED_STATUS && limit != null && i >= limit;
    if (over) overIds.push(r.id);
    if (over !== r.over) {
      await tx
        .update(restaurants)
        .set({ overPlanLimit: over, updatedAt: new Date() })
        .where(and(eq(restaurants.id, r.id), eq(restaurants.orgId, orgId)));
    }
  }
  return overIds;
}
