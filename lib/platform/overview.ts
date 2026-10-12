/**
 * Numbers of the whole platform for the platform area: revenue, trials,
 * failed payments, signups, churn, usage and the health of every restaurant.
 *
 * Everything comes from local billing state (the organisation columns, the
 * usage counters, the ledger, the webhook log). Nothing here calls Stripe.
 * Status always means the status that applies now (`resolveBillingState`),
 * not the stored column.
 */
import { and, asc, desc, eq, gte, lt, max, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingPeriods,
  creditLedger,
  organisations,
  reservationUsage,
  reservations,
  restaurants,
  staffDevices,
  stripeEvents,
  stripeObjects,
  userRestaurants,
  users,
} from "@/lib/db/schema";
import { addDaysStr, zonedDateTime } from "@/lib/dates";
import { bookingGate, type GateClosedReason } from "@/lib/billing/gate";
import {
  LOYALTY_ADDON,
  PLAN_LIST,
  RESERVATION_PACK,
  foundingPartnerPriceCents,
  planName,
  type PlanId,
} from "@/lib/billing/plans";
import { isMetered, quotaStatus, type QuotaPhase } from "@/lib/billing/quota";
import {
  orphanBillingState,
  resolveBillingState,
  type BillingState,
  type BillingStatus,
  type OrganisationRow,
  type PausedReason,
} from "@/lib/billing/state";
import {
  BILLING_TIMEZONE,
  berlinDate,
  berlinDaysBetween,
  billingPeriodFor,
  billingPeriodResetAt,
  formatPeriod,
} from "@/lib/billing/time";

/** Trials that end within this many days count as "ending soon". */
export const TRIAL_ENDING_WINDOW_DAYS = 14;
/** Weeks shown in the signup chart, the current one included. */
export const SIGNUP_WEEKS = 12;
/** Months shown in the churn chart, the current one included. */
export const CHURN_MONTHS = 6;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ── Revenue ──────────────────────────────────────────────────────────

export interface SubscriptionRevenue {
  planCents: number;
  addonCents: number;
  totalCents: number;
  /** The plan is counted with the founding-partner discount. */
  foundingPartner: boolean;
}

/**
 * What an organisation pays per month, or `null` when it pays nothing.
 *
 * Counts: active or past due (as it applies now), with a subscription that
 * exists at Stripe, not exempt. Trials, exempt accounts, paused and cancelled
 * organisations do not count. The amount is the plan's list price plus the
 * loyalty add-on while it is booked. A founding partner pays the plan 30 %
 * less (S3PR-03, the coupon applies to the plan products only), so the plan
 * counts with that discount and the add-on at its full price (S3B2-01).
 * Reservation packs are one-time payments and never part of it.
 */
export function subscriptionRevenue(state: BillingState): SubscriptionRevenue | null {
  if (state.exempt || !state.hasLiveSubscription) return null;
  if (state.status !== "active" && state.status !== "past_due") return null;
  const foundingPartner = state.foundingPartner;
  const planCents = foundingPartner ? foundingPartnerPriceCents(state.plan.priceCents) : state.plan.priceCents;
  const addonCents = state.addonLoyalty ? LOYALTY_ADDON.priceCents : 0;
  return { planCents, addonCents, totalCents: planCents + addonCents, foundingPartner };
}

export interface MrrSummary {
  /** Monthly recurring revenue in cents. */
  cents: number;
  /** Paying subscriptions (one per organisation). */
  subscriptions: number;
  planCents: number;
  addonCents: number;
  /** Subscriptions that include the loyalty add-on. */
  addonSubscriptions: number;
  /** Subscriptions whose plan is counted with the founding-partner discount. */
  foundingPartners: number;
  /** `priceCents` is the list price; `cents` counts each founding partner's discount. */
  byPlan: {
    id: PlanId;
    name: string;
    priceCents: number;
    subscriptions: number;
    foundingPartners: number;
    cents: number;
  }[];
}

export function summariseMrr(states: readonly BillingState[]): MrrSummary {
  const byPlan = PLAN_LIST.map((p) => ({
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    subscriptions: 0,
    foundingPartners: 0,
    cents: 0,
  }));
  const mrr: MrrSummary = {
    cents: 0,
    subscriptions: 0,
    planCents: 0,
    addonCents: 0,
    addonSubscriptions: 0,
    foundingPartners: 0,
    byPlan,
  };
  for (const state of states) {
    const revenue = subscriptionRevenue(state);
    if (!revenue) continue;
    mrr.cents += revenue.totalCents;
    mrr.subscriptions += 1;
    mrr.planCents += revenue.planCents;
    mrr.addonCents += revenue.addonCents;
    if (revenue.addonCents > 0) mrr.addonSubscriptions += 1;
    if (revenue.foundingPartner) mrr.foundingPartners += 1;
    const plan = byPlan.find((p) => p.id === state.plan.id);
    if (plan) {
      plan.subscriptions += 1;
      if (revenue.foundingPartner) plan.foundingPartners += 1;
      plan.cents += revenue.planCents;
    }
  }
  return mrr;
}

// ── Organisations ────────────────────────────────────────────────────

export type UnmeteredReason = "exempt" | "trial" | "unlimited" | "paused";

export type NextDateKind =
  /** Next charge on this date. */
  | "charge"
  /** Cancelled: the subscription ends on this date. */
  | "ends"
  | "trial_ends"
  /** Past due: online booking pauses on this date. */
  | "pauses"
  | "paused_since"
  | "ended_since"
  | "none";

export interface OrganisationUsage {
  metered: boolean;
  unmeteredReason: UnmeteredReason | null;
  phase: QuotaPhase;
  quota: number | null;
  used: number;
  packUsed: number;
  grace: number;
  graceUsed: number;
  /** used / quota, 0 when unmetered. */
  share: number;
  /** Online reservations counted this month, whatever paid for them. */
  counted: number;
}

export interface OrganisationRestaurant {
  id: string;
  name: string;
  slug: string;
  status: string;
  overPlanLimit: boolean;
  /** Online reservations counted this month. */
  counted: number;
}

export interface PlatformOrganisation {
  id: string;
  name: string;
  billingEmail: string;
  createdAt: string;
  plan: { id: PlanId; name: string; priceCents: number };
  /** Status that applies now. `exempt` wins over it. */
  status: BillingStatus;
  storedStatus: BillingStatus;
  exempt: boolean;
  foundingPartner: boolean;
  hasLiveSubscription: boolean;
  /** Counts towards MRR. */
  paying: boolean;
  mrrCents: number;
  next: { kind: NextDateKind; at: string | null };
  trialEndsAt: string | null;
  pastDueSince: string | null;
  pausesAt: string | null;
  pausedAt: string | null;
  pausedReason: PausedReason | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingPlan: { id: PlanId; name: string; from: string | null } | null;
  addon: { booked: boolean; endsAt: string | null; endedAt: string | null; priceCents: number };
  packCredits: number;
  restaurantCount: number;
  /** `null`: no limit (exempt). */
  restaurantLimit: number | null;
  overLimitCount: number;
  restaurants: OrganisationRestaurant[];
  usage: OrganisationUsage;
}

function nextDate(state: BillingState): PlatformOrganisation["next"] {
  if (state.exempt) return { kind: "none", at: null };
  switch (state.status) {
    case "trialing":
      return { kind: "trial_ends", at: iso(state.trialEndsAt) };
    case "past_due":
      return { kind: "pauses", at: iso(state.pausesAt) };
    case "paused":
      return { kind: "paused_since", at: iso(state.pausedAt) };
    case "cancelled":
      return { kind: "ended_since", at: iso(state.pausedAt) };
    default:
      if (!state.hasLiveSubscription || !state.currentPeriodEnd) return { kind: "none", at: null };
      return { kind: state.cancelAtPeriodEnd ? "ends" : "charge", at: iso(state.currentPeriodEnd) };
  }
}

function unmeteredReason(state: BillingState): UnmeteredReason | null {
  if (isMetered(state)) return null;
  if (state.exempt) return "exempt";
  if (state.status === "trialing") return "trial";
  if (state.status === "paused" || state.status === "cancelled") return "paused";
  return "unlimited";
}

interface Loaded {
  now: Date;
  period: string;
  orgRows: OrganisationRow[];
  states: Map<string, BillingState>;
  organisations: PlatformOrganisation[];
  restaurantRows: RestaurantRow[];
  usageByOrg: Map<string, { used: number; packUsed: number; overage: number }>;
}

type RestaurantRow = {
  id: string;
  orgId: string | null;
  name: string;
  slug: string;
  status: string;
  bookingPageActive: boolean;
  overPlanLimit: boolean;
  createdAt: Date;
};

async function loadOrganisations(now: Date): Promise<Loaded> {
  const period = billingPeriodFor(now);
  const [orgRows, restaurantRows, periodRows, countedRows] = await Promise.all([
    db.select().from(organisations).orderBy(asc(organisations.name), asc(organisations.id)),
    db
      .select({
        id: restaurants.id,
        orgId: restaurants.orgId,
        name: restaurants.name,
        slug: restaurants.slug,
        status: restaurants.status,
        bookingPageActive: restaurants.bookingPageActive,
        overPlanLimit: restaurants.overPlanLimit,
        createdAt: restaurants.createdAt,
      })
      .from(restaurants)
      .orderBy(asc(restaurants.createdAt), asc(restaurants.id)),
    db
      .select({
        orgId: billingPeriods.orgId,
        used: billingPeriods.used,
        packUsed: billingPeriods.packUsed,
        overage: billingPeriods.overage,
      })
      .from(billingPeriods)
      .where(eq(billingPeriods.period, period)),
    db
      .select({
        restaurantId: reservationUsage.restaurantId,
        n: sql<number>`count(*)::int`,
      })
      .from(reservationUsage)
      .where(and(eq(reservationUsage.period, period), sql`${reservationUsage.releasedAt} IS NULL`))
      .groupBy(reservationUsage.restaurantId),
  ]);

  const usageByOrg = new Map(periodRows.map((r) => [r.orgId, r]));
  const countedByRestaurant = new Map(countedRows.map((r) => [r.restaurantId, r.n]));
  const restaurantsByOrg = new Map<string, RestaurantRow[]>();
  for (const r of restaurantRows) {
    if (!r.orgId) continue;
    const list = restaurantsByOrg.get(r.orgId) ?? [];
    list.push(r);
    restaurantsByOrg.set(r.orgId, list);
  }

  const states = new Map<string, BillingState>();
  const list = orgRows.map((org): PlatformOrganisation => {
    const state = resolveBillingState(org, now);
    states.set(org.id, state);
    const counter = usageByOrg.get(org.id);
    const quota = quotaStatus(
      state,
      counter ? { period, used: counter.used, packUsed: counter.packUsed, overage: counter.overage } : null,
    );
    const own = (restaurantsByOrg.get(org.id) ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      overPlanLimit: r.overPlanLimit,
      counted: countedByRestaurant.get(r.id) ?? 0,
    }));
    const revenue = subscriptionRevenue(state);
    return {
      id: org.id,
      name: org.name,
      billingEmail: org.billingEmail,
      createdAt: org.createdAt.toISOString(),
      plan: { id: state.plan.id, name: state.plan.name, priceCents: state.plan.priceCents },
      status: state.status,
      storedStatus: state.storedStatus,
      exempt: state.exempt,
      foundingPartner: state.foundingPartner,
      hasLiveSubscription: state.hasLiveSubscription,
      paying: revenue != null,
      mrrCents: revenue?.totalCents ?? 0,
      next: nextDate(state),
      trialEndsAt: iso(state.trialEndsAt),
      pastDueSince: iso(state.pastDueSince),
      pausesAt: iso(state.pausesAt),
      pausedAt: iso(state.pausedAt),
      pausedReason: state.pausedReason,
      currentPeriodEnd: iso(state.currentPeriodEnd),
      cancelAtPeriodEnd: state.cancelAtPeriodEnd,
      pendingPlan: state.pendingPlan
        ? { id: state.pendingPlan, name: planName(state.pendingPlan), from: iso(state.pendingPlanFrom) }
        : null,
      addon: {
        booked: state.addonLoyalty,
        endsAt: iso(state.addonLoyaltyEndsAt),
        endedAt: iso(state.addonLoyaltyEndedAt),
        priceCents: LOYALTY_ADDON.priceCents,
      },
      packCredits: state.packCredits,
      // Archived restaurants are listed with their status but take no place.
      restaurantCount: own.filter((r) => r.status !== "archived").length,
      restaurantLimit: state.exempt ? null : state.plan.restaurantLimit,
      overLimitCount: own.filter((r) => r.overPlanLimit).length,
      restaurants: own,
      usage: {
        metered: quota.metered,
        unmeteredReason: unmeteredReason(state),
        phase: quota.phase,
        quota: quota.quota,
        used: quota.used,
        packUsed: counter?.packUsed ?? 0,
        grace: quota.grace,
        graceUsed: quota.graceUsed,
        share: quota.share,
        counted: own.reduce((sum, r) => sum + r.counted, 0),
      },
    };
  });

  return { now, period, orgRows, states, organisations: list, restaurantRows, usageByOrg };
}

// ── Failed webhook events ────────────────────────────────────────────

export interface FailedStripeEvent {
  id: string;
  type: string;
  receivedAt: string;
  attempts: number;
  error: string | null;
  /** Organisation the event belongs to, when the payload names one we know. */
  orgId: string | null;
  orgName: string | null;
}

/** Ids a Stripe payload may carry that lead to an organisation. */
function payloadRefs(payload: unknown): string[] {
  const object = (payload as { data?: { object?: Record<string, unknown> } } | null)?.data?.object;
  if (!object || typeof object !== "object") return [];
  const refs: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value) refs.push(value);
    else if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string") {
      refs.push((value as { id: string }).id);
    }
  };
  push(object.id);
  push(object.customer);
  push(object.subscription);
  push(object.client_reference_id);
  const metadata = object.metadata as Record<string, unknown> | null | undefined;
  push(metadata?.orgId);
  return refs;
}

async function loadFailedEvents(orgRows: readonly OrganisationRow[]): Promise<FailedStripeEvent[]> {
  const rows = await db
    .select()
    .from(stripeEvents)
    .where(eq(stripeEvents.status, "failed"))
    .orderBy(desc(stripeEvents.receivedAt), asc(stripeEvents.id));
  if (rows.length === 0) return [];

  const objects = await db
    .select({ objectId: stripeObjects.objectId, orgId: stripeObjects.orgId })
    .from(stripeObjects);
  const orgByRef = new Map<string, string>();
  for (const o of objects) if (o.orgId) orgByRef.set(o.objectId, o.orgId);
  const names = new Map<string, string>();
  for (const org of orgRows) {
    names.set(org.id, org.name);
    orgByRef.set(org.id, org.id);
    if (org.stripeCustomerId) orgByRef.set(org.stripeCustomerId, org.id);
    if (org.stripeSubscriptionId) orgByRef.set(org.stripeSubscriptionId, org.id);
  }

  return rows.map((row) => {
    const refs = [row.objectId, ...payloadRefs(row.payload)];
    const orgId = refs.map((ref) => (ref ? orgByRef.get(ref) : undefined)).find(Boolean) ?? null;
    return {
      id: row.id,
      type: row.type,
      receivedAt: row.receivedAt.toISOString(),
      attempts: row.attempts,
      error: row.error,
      orgId,
      orgName: orgId ? (names.get(orgId) ?? null) : null,
    };
  });
}

// ── Billing page ─────────────────────────────────────────────────────

export interface PlatformBilling {
  generatedAt: string;
  /** Current usage month, YYYY-MM-01 (Europe/Berlin). */
  period: string;
  periodLabel: string;
  mrr: MrrSummary;
  organisations: PlatformOrganisation[];
  failedEvents: FailedStripeEvent[];
}

/** The organisations with their billing state, and the MRR they add up to. */
export async function loadPlatformBilling(now: Date = new Date()): Promise<PlatformBilling> {
  const loaded = await loadOrganisations(now);
  return {
    generatedAt: now.toISOString(),
    period: loaded.period,
    periodLabel: formatPeriod(loaded.period),
    mrr: summariseMrr([...loaded.states.values()]),
    organisations: loaded.organisations,
    failedEvents: await loadFailedEvents(loaded.orgRows),
  };
}

// ── Overview ─────────────────────────────────────────────────────────

export type ChurnKind =
  /** The subscription has ended. */
  | "cancelled"
  /** Cancelled to the period end; still running. */
  | "scheduled"
  /** Paused after 14 days without payment. */
  | "payment_failed"
  /** The trial ended without a subscription. */
  | "trial_expired";

export interface RestaurantHealth {
  id: string;
  name: string;
  slug: string;
  orgId: string | null;
  orgName: string | null;
  status: string;
  /** Newest reservation of any source, by creation time. */
  lastReservationAt: string | null;
  /** Newest web login of a member of this restaurant (`users.last_login_at`). */
  lastStaffLoginAt: string | null;
  /** Newest contact of a paired staff-app device (`staff_devices.last_seen_at`). */
  lastDeviceSeenAt: string | null;
  booking: { open: boolean; reasons: GateClosedReason[]; pausedReason: PausedReason | null };
  overPlanLimit: boolean;
}

export interface PlatformOverview {
  generatedAt: string;
  period: string;
  periodLabel: string;
  totals: { organisations: number; restaurants: number };
  mrr: MrrSummary;
  /** Reservation packs bought this month: one-time revenue, not part of MRR. */
  packs: { purchases: number; credits: number; packs: number; cents: number };
  trials: {
    /** Organisations on a trial right now. */
    running: number;
    windowDays: number;
    endingSoon: { orgId: string; name: string; plan: string; trialEndsAt: string; daysLeft: number }[];
  };
  pastDue: {
    orgId: string;
    name: string;
    plan: string;
    mrrCents: number;
    pastDueSince: string | null;
    pausesAt: string | null;
  }[];
  signups: {
    total: number;
    weeks: { weekStart: string; isoWeek: number; isoYear: number; count: number }[];
    organisations: { orgId: string; name: string; createdAt: string; weekStart: string; status: BillingStatus; exempt: boolean }[];
  };
  churn: {
    months: { month: string; label: string; cancelled: number; trialExpired: number }[];
    rows: { orgId: string; name: string; plan: string; kind: ChurnKind; at: string; month: string }[];
  };
  usage: {
    orgId: string;
    name: string;
    plan: string;
    usage: OrganisationUsage;
    packCredits: number;
    restaurants: { id: string; name: string; counted: number }[];
  }[];
  health: RestaurantHealth[];
  overLimit: { id: string; name: string; slug: string; orgId: string | null; orgName: string | null }[];
  failedEvents: FailedStripeEvent[];
  exempt: { orgId: string; name: string; plan: string; foundingPartner: boolean; restaurantCount: number }[];
}

/** Monday (YYYY-MM-DD) of the ISO week that contains a calendar date. */
function mondayOf(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDaysStr(dateStr, -((dow + 6) % 7));
}

/** ISO 8601 week number and week-year of a calendar date. */
function isoWeekOf(dateStr: string): { isoWeek: number; isoYear: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  // The Thursday of the week decides the year.
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
  const isoYear = date.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  const isoWeek = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return { isoWeek, isoYear };
}

/** "2026-10" plus `delta` months. */
function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const billingReasons = new Set<GateClosedReason>(["paused", "over_plan_limit", "quota"]);

/**
 * Whether guests can book at a restaurant right now, and every reason why
 * not. The gate (lib/billing/gate.ts) names the first reason only; a page
 * can be closed for several. One function for the overview and for the
 * restaurant list and page, so they cannot say different things.
 */
export function bookingHealth(
  r: { status: string; bookingPageActive: boolean | null; overPlanLimit: boolean },
  state: BillingState,
  usageNow: Parameters<typeof bookingGate>[2],
): RestaurantHealth["booking"] {
  const gate = bookingGate(r, state, usageNow);
  const reasons: GateClosedReason[] = [];
  if (r.status === "archived") reasons.push("archived");
  if (r.status === "setup") reasons.push("setup");
  // In setup the switch says nothing: the restaurant has not gone live.
  else if (r.bookingPageActive === false) reasons.push("restaurant_off");
  if (r.status === "suspended") reasons.push("platform_lock");
  const billing = bookingGate(
    { bookingPageActive: true, status: "active", overPlanLimit: r.overPlanLimit },
    state,
    usageNow,
  );
  if (!billing.open && billingReasons.has(billing.reason)) reasons.push(billing.reason);
  return {
    open: gate.open,
    reasons: gate.open ? [] : reasons,
    pausedReason: reasons.includes("paused") ? state.pausedReason : null,
  };
}

export async function loadPlatformOverview(now: Date = new Date()): Promise<PlatformOverview> {
  const loaded = await loadOrganisations(now);
  const { period, states, organisations: orgs, restaurantRows, usageByOrg } = loaded;
  const periodStart = zonedDateTime(period, "00:00", BILLING_TIMEZONE);
  const periodEnd = billingPeriodResetAt(period);

  const [lastReservations, lastLogins, lastDevices, [packs], failedEvents] = await Promise.all([
    db
      .select({
        restaurantId: reservations.restaurantId,
        at: max(reservations.createdAt),
      })
      .from(reservations)
      .groupBy(reservations.restaurantId),
    db
      .select({
        restaurantId: userRestaurants.restaurantId,
        at: max(users.lastLoginAt),
      })
      .from(userRestaurants)
      .innerJoin(users, eq(users.id, userRestaurants.userId))
      .groupBy(userRestaurants.restaurantId),
    db
      .select({ restaurantId: staffDevices.restaurantId, at: max(staffDevices.lastSeenAt) })
      .from(staffDevices)
      .groupBy(staffDevices.restaurantId),
    db
      .select({
        purchases: sql<number>`count(*)::int`,
        credits: sql<number>`COALESCE(SUM(${creditLedger.delta}), 0)::int`,
      })
      .from(creditLedger)
      .where(
        and(
          eq(creditLedger.reason, "purchase"),
          gte(creditLedger.createdAt, periodStart),
          lt(creditLedger.createdAt, periodEnd),
        ),
      ),
    loadFailedEvents(loaded.orgRows),
  ]);

  // Trials and failed payments.
  const today = berlinDate(now);
  const endingSoon: PlatformOverview["trials"]["endingSoon"] = [];
  const pastDue: PlatformOverview["pastDue"] = [];
  let runningTrials = 0;
  for (const org of orgs) {
    if (org.exempt) continue;
    if (org.status === "trialing") {
      runningTrials += 1;
      if (org.trialEndsAt) {
        const daysLeft = berlinDaysBetween(now, new Date(org.trialEndsAt));
        if (daysLeft <= TRIAL_ENDING_WINDOW_DAYS) {
          endingSoon.push({
            orgId: org.id,
            name: org.name,
            plan: org.plan.name,
            trialEndsAt: org.trialEndsAt,
            daysLeft,
          });
        }
      }
    }
    if (org.status === "past_due") {
      pastDue.push({
        orgId: org.id,
        name: org.name,
        plan: org.plan.name,
        mrrCents: org.mrrCents,
        pastDueSince: org.pastDueSince,
        pausesAt: org.pausesAt,
      });
    }
  }
  endingSoon.sort((a, b) => a.trialEndsAt.localeCompare(b.trialEndsAt));
  pastDue.sort((a, b) => (a.pausesAt ?? "").localeCompare(b.pausesAt ?? ""));

  // Signups: organisations created per ISO week (Europe/Berlin).
  const thisMonday = mondayOf(today);
  const weeks = Array.from({ length: SIGNUP_WEEKS }, (_, i) => {
    const weekStart = addDaysStr(thisMonday, -7 * (SIGNUP_WEEKS - 1 - i));
    return { weekStart, ...isoWeekOf(weekStart), count: 0 };
  });
  const weekIndex = new Map(weeks.map((w, i) => [w.weekStart, i]));
  const signedUp: PlatformOverview["signups"]["organisations"] = [];
  for (const org of orgs) {
    const weekStart = mondayOf(berlinDate(new Date(org.createdAt)));
    const index = weekIndex.get(weekStart);
    if (index === undefined) continue;
    weeks[index].count += 1;
    signedUp.push({
      orgId: org.id,
      name: org.name,
      createdAt: org.createdAt,
      weekStart,
      status: org.status,
      exempt: org.exempt,
    });
  }
  signedUp.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Churn, from the state every organisation is in now.
  const churnRows: PlatformOverview["churn"]["rows"] = [];
  for (const org of orgs) {
    if (org.exempt) continue;
    let kind: ChurnKind | null = null;
    let at: string | null = null;
    if (org.status === "cancelled") {
      kind = "cancelled";
      at = org.pausedAt;
    } else if (org.status === "paused") {
      kind =
        org.pausedReason === "trial_expired"
          ? "trial_expired"
          : org.pausedReason === "payment_failed"
            ? "payment_failed"
            : "cancelled";
      at = org.pausedAt;
    } else if (org.cancelAtPeriodEnd && org.hasLiveSubscription && org.currentPeriodEnd) {
      kind = "scheduled";
      at = org.currentPeriodEnd;
    }
    if (!kind || !at) continue;
    churnRows.push({
      orgId: org.id,
      name: org.name,
      plan: org.plan.name,
      kind,
      at,
      month: berlinDate(new Date(at)).slice(0, 7),
    });
  }
  const thisMonth = period.slice(0, 7);
  const monthKeys = Array.from({ length: CHURN_MONTHS }, (_, i) =>
    addMonths(thisMonth, i - (CHURN_MONTHS - 1)),
  );
  // A subscription cancelled to its period end may end next month.
  const nextMonth = addMonths(thisMonth, 1);
  if (churnRows.some((r) => r.month === nextMonth)) monthKeys.push(nextMonth);
  const months = monthKeys.map((month) => ({
    month,
    label: formatPeriod(`${month}-01`),
    cancelled: 0,
    trialExpired: 0,
  }));
  const shownChurn = churnRows
    .filter((row) => monthKeys.includes(row.month))
    .sort((a, b) => b.at.localeCompare(a.at));
  for (const row of shownChurn) {
    const bucket = months.find((m) => m.month === row.month);
    if (!bucket) continue;
    if (row.kind === "trial_expired") bucket.trialExpired += 1;
    else bucket.cancelled += 1;
  }

  // Usage: metered organisations first, fullest first.
  const usage = orgs
    .map((org) => ({
      orgId: org.id,
      name: org.name,
      plan: org.plan.name,
      usage: org.usage,
      packCredits: org.packCredits,
      restaurants: org.restaurants.map((r) => ({ id: r.id, name: r.name, counted: r.counted })),
    }))
    .sort(
      (a, b) =>
        Number(b.usage.metered) - Number(a.usage.metered) ||
        b.usage.share - a.usage.share ||
        b.usage.counted - a.usage.counted ||
        a.name.localeCompare(b.name, "de"),
    );

  // Health of every restaurant.
  const orgNames = new Map(orgs.map((o) => [o.id, o.name]));
  const lastReservationAt = new Map(lastReservations.map((r) => [r.restaurantId, r.at]));
  const lastLoginAt = new Map(lastLogins.map((r) => [r.restaurantId, r.at]));
  const lastDeviceAt = new Map(lastDevices.map((r) => [r.restaurantId, r.at]));
  const health = restaurantRows
    .map((r): RestaurantHealth => {
      const state = (r.orgId ? states.get(r.orgId) : null) ?? orphanBillingState();
      const counter = r.orgId ? usageByOrg.get(r.orgId) : undefined;
      const usageNow = counter
        ? { period, used: counter.used, packUsed: counter.packUsed, overage: counter.overage }
        : null;
      return {
        id: r.id,
        name: r.name,
        slug: r.slug,
        orgId: r.orgId,
        orgName: r.orgId ? (orgNames.get(r.orgId) ?? null) : null,
        status: r.status,
        lastReservationAt: iso(lastReservationAt.get(r.id)),
        lastStaffLoginAt: iso(lastLoginAt.get(r.id)),
        lastDeviceSeenAt: iso(lastDeviceAt.get(r.id)),
        booking: bookingHealth(r, state, usageNow),
        overPlanLimit: r.overPlanLimit,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "de"));

  const packCount = packs ? packs.credits / RESERVATION_PACK.size : 0;

  return {
    generatedAt: now.toISOString(),
    period,
    periodLabel: formatPeriod(period),
    totals: { organisations: orgs.length, restaurants: restaurantRows.length },
    mrr: summariseMrr([...states.values()]),
    packs: {
      purchases: packs?.purchases ?? 0,
      credits: packs?.credits ?? 0,
      packs: packCount,
      cents: Math.round(packCount * RESERVATION_PACK.priceCents),
    },
    trials: { running: runningTrials, windowDays: TRIAL_ENDING_WINDOW_DAYS, endingSoon },
    pastDue,
    signups: {
      total: weeks.reduce((sum, w) => sum + w.count, 0),
      weeks,
      organisations: signedUp,
    },
    churn: { months, rows: shownChurn },
    usage,
    health,
    overLimit: health
      .filter((r) => r.overPlanLimit)
      .map((r) => ({ id: r.id, name: r.name, slug: r.slug, orgId: r.orgId, orgName: r.orgName })),
    failedEvents,
    exempt: orgs
      .filter((o) => o.exempt)
      .map((o) => ({
        orgId: o.id,
        name: o.name,
        plan: o.plan.name,
        foundingPartner: o.foundingPartner,
        restaurantCount: o.restaurantCount,
      })),
  };
}
