/**
 * Billing state of an organisation, as the rest of the app should see it.
 *
 * The database stores what last happened (a webhook, a cron run). What applies
 * *now* also depends on the clock: a trial that ended an hour ago is paused
 * even if no cron has run since. `resolveBillingState` applies those lazy
 * transitions, so no behaviour ever waits for a cron job; the cron only makes
 * them permanent and sends the mails.
 */
import { eq } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import {
  PAST_DUE_GRACE_DAYS,
  isPlanId,
  planOf,
  type PlanDefinition,
  type PlanId,
} from "./plans";
import { addDays } from "./time";
import { effectiveTrialEnd, trialsEnd } from "./trial";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DbOrTx = Database | Tx;

export type OrganisationRow = typeof organisations.$inferSelect;
export type BillingStatus = OrganisationRow["billingStatus"];

export type PausedReason =
  | "trial_expired"
  | "payment_failed"
  | "subscription_ended"
  | "stripe_paused";

/** Stripe subscription statuses that mean "this subscription exists and bills". */
export const LIVE_SUBSCRIPTION_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
] as const;

export function isLiveSubscriptionStatus(status: string | null | undefined): boolean {
  return !!status && (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(status);
}

export interface BillingState {
  /** `null`: a restaurant without an organisation. Treated like an exempt one. */
  orgId: string | null;
  /** No charge, no quota, never paused (decision B15). Wins over `status`. */
  exempt: boolean;
  foundingPartner: boolean;
  /** Status that applies now (lazy transitions applied). */
  status: BillingStatus;
  /** Status as stored; differs from `status` until the cron catches up. */
  storedStatus: BillingStatus;
  /** Plan that applies now (a due downgrade is already applied). */
  plan: PlanDefinition;
  storedPlan: PlanId;
  /** A downgrade that has not taken effect yet. */
  pendingPlan: PlanId | null;
  pendingPlanFrom: Date | null;
  /** The end that applies; null while the trial runs on (lib/billing/trial.ts). */
  trialEndsAt: Date | null;
  pastDueSince: Date | null;
  /** While past due: the moment online booking pauses. */
  pausesAt: Date | null;
  /** Since when the organisation is paused or cancelled (effective). */
  pausedAt: Date | null;
  pausedReason: PausedReason | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /** A Stripe subscription exists and has not ended. */
  hasLiveSubscription: boolean;
  packCredits: number;
  /** The loyalty add-on is booked and has not ended. */
  addonLoyalty: boolean;
  /** Booked but ending: the date it ends. */
  addonLoyaltyEndsAt: Date | null;
  /** Ended: when. */
  addonLoyaltyEndedAt: Date | null;
  /** Trialing, active, past due or exempt: everything works. */
  serviceActive: boolean;
}

/** State for a restaurant that has no organisation (should not exist after 0042). */
export function orphanBillingState(): BillingState {
  return {
    orgId: null,
    exempt: true,
    foundingPartner: false,
    status: "active",
    storedStatus: "active",
    plan: planOf("starter"),
    storedPlan: "starter",
    pendingPlan: null,
    pendingPlanFrom: null,
    trialEndsAt: null,
    pastDueSince: null,
    pausesAt: null,
    pausedAt: null,
    pausedReason: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    hasLiveSubscription: false,
    packCredits: 0,
    addonLoyalty: false,
    addonLoyaltyEndsAt: null,
    addonLoyaltyEndedAt: null,
    serviceActive: true,
  };
}

/** Pure: stored row + clock -> the state that applies at `now`. */
export function resolveBillingState(org: OrganisationRow, now: Date = new Date()): BillingState {
  const t = now.getTime();
  const storedPlan: PlanId = isPlanId(org.plan) ? org.plan : "starter";

  // A scheduled downgrade applies from its date, cron or not.
  const downgradeDue =
    org.pendingPlan != null && org.pendingPlanFrom != null && org.pendingPlanFrom.getTime() <= t;
  const plan = planOf(downgradeDue ? org.pendingPlan : storedPlan);
  const pendingPlan = downgradeDue ? null : (org.pendingPlan ?? null);
  const pendingPlanFrom = downgradeDue ? null : (org.pendingPlanFrom ?? null);

  let status: BillingStatus = org.billingStatus;
  let pausedAt = org.pausedAt ?? null;
  let pausedReason = (org.pausedReason as PausedReason | null) ?? null;
  let pausesAt: Date | null = null;

  let trialEndsAt = org.trialEndsAt ?? null;
  if (status === "trialing" || (status === "paused" && pausedReason === "trial_expired")) {
    trialEndsAt = effectiveTrialEnd(trialEndsAt);
    if (!trialsEnd() || (trialEndsAt && trialEndsAt.getTime() > t)) {
      status = "trialing";
    } else if (status === "trialing" && trialEndsAt) {
      status = "paused";
      pausedAt = trialEndsAt;
      pausedReason = "trial_expired";
    }
  }
  if (status === "past_due") {
    const since = org.pastDueSince ?? now;
    pausesAt = addDays(since, PAST_DUE_GRACE_DAYS);
    if (pausesAt.getTime() <= t) {
      status = "paused";
      pausedAt = pausesAt;
      pausedReason = "payment_failed";
      pausesAt = null;
    }
  }
  if (status !== "paused" && status !== "cancelled") {
    pausedAt = null;
    pausedReason = null;
  } else if (!pausedAt) {
    // Paused without a date (hand-edited row): count the staff grace from now.
    pausedAt = now;
  }

  const exempt = org.billingExempt;
  const endedAt = org.addonLoyaltyEndedAt ?? null;
  const addonRunning = org.addonLoyalty && (!endedAt || endedAt.getTime() > t);

  return {
    orgId: org.id,
    exempt,
    foundingPartner: org.foundingPartner,
    status,
    storedStatus: org.billingStatus,
    plan,
    storedPlan,
    pendingPlan,
    pendingPlanFrom,
    trialEndsAt,
    pastDueSince: org.pastDueSince ?? null,
    pausesAt,
    pausedAt,
    pausedReason,
    currentPeriodEnd: org.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: org.cancelAtPeriodEnd,
    stripeCustomerId: org.stripeCustomerId ?? null,
    stripeSubscriptionId: org.stripeSubscriptionId ?? null,
    hasLiveSubscription:
      !!org.stripeSubscriptionId && isLiveSubscriptionStatus(org.stripeSubscriptionStatus),
    packCredits: org.packCredits,
    addonLoyalty: addonRunning,
    addonLoyaltyEndsAt: addonRunning ? endedAt : null,
    addonLoyaltyEndedAt: addonRunning ? null : endedAt,
    serviceActive: exempt || status === "trialing" || status === "active" || status === "past_due",
  };
}

/** Billing state of an organisation, or `null` when it does not exist. */
export async function loadBillingStateForOrg(
  orgId: string,
  now: Date = new Date(),
  conn: DbOrTx = db,
): Promise<BillingState | null> {
  const [org] = await conn
    .select()
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  return org ? resolveBillingState(org, now) : null;
}

/**
 * Billing state for a restaurant. A restaurant without an organisation gets
 * the orphan state (nothing is blocked); `null` only when the restaurant does
 * not exist.
 */
export async function loadBillingStateForRestaurant(
  restaurantId: string,
  now: Date = new Date(),
  conn: DbOrTx = db,
): Promise<BillingState | null> {
  const [row] = await conn
    .select({ restaurantId: restaurants.id, org: organisations })
    .from(restaurants)
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  if (!row) return null;
  return row.org ? resolveBillingState(row.org, now) : orphanBillingState();
}
