/**
 * Billing rules that need no database: plans, the calendar, lazy state
 * transitions, the booking gate, staff and loyalty access, quota phases, and
 * how a Stripe subscription payload is read.
 */
import { describe, expect, it, vi } from "vitest";

// The modules under test import the database client for their loader
// functions. Nothing here calls those; the mock keeps unit tests offline.
vi.mock("@/lib/db", () => ({ db: {} }));

import {
  LOYALTY_ADDON,
  PLANS,
  RESERVATION_PACK,
  comparePlans,
  formatEur,
  graceFor,
  planOf,
} from "@/lib/billing/plans";
import {
  berlinDaysBetween,
  billingPeriodFor,
  billingPeriodResetAt,
  formatBerlinDate,
  nextBillingPeriod,
  trialEndFor,
} from "@/lib/billing/time";
import { resolveBillingState, type OrganisationRow } from "@/lib/billing/state";
import { bookingGate, hasAddon, loyaltyAccess, staffMayCreate, tenantAccess, tenantLockout } from "@/lib/billing/gate";
import { isMetered, quotaStatus, type PastMonth } from "@/lib/billing/quota";
import { classifyPrice } from "@/lib/billing/stripe-prices";
import { snapshotOf } from "@/lib/billing/subscription";
import { subscription } from "../fixtures/stripe/events";

const utc = (iso: string) => new Date(`${iso}Z`);

function org(overrides: Partial<OrganisationRow> = {}): OrganisationRow {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Testwirtschaft GmbH",
    plan: "starter",
    billingEmail: "rechnung@platzeo-test.example",
    billingStatus: "active",
    trialEndsAt: null,
    billingExempt: false,
    foundingPartner: false,
    stripeCustomerId: "cus_test",
    stripeSubscriptionId: "sub_test",
    stripeSubscriptionStatus: "active",
    stripeSyncedAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlan: null,
    pendingPlanFrom: null,
    pendingKeepRestaurants: null,
    pastDueSince: null,
    pausedAt: null,
    pausedReason: null,
    addonLoyalty: false,
    addonLoyaltyEndedAt: null,
    packCredits: 0,
    smsCredits: 0,
    requireTwoFactor: false,
    smallBusiness: false,
    createdAt: utc("2026-01-01T00:00:00"),
    updatedAt: utc("2026-01-01T00:00:00"),
    ...overrides,
  };
}

const openRestaurant = { bookingPageActive: true, status: "active", overPlanLimit: false };
const NOW = utc("2026-10-15T10:00:00");

describe("plans (the pricing page)", () => {
  it("has the prices, quotas and restaurant limits of the pricing page", () => {
    expect(PLANS.starter).toMatchObject({ priceEur: 8, reservationQuota: 50, restaurantLimit: 1 });
    expect(PLANS.pro).toMatchObject({ priceEur: 28, reservationQuota: 200, restaurantLimit: 2 });
    expect(PLANS.kette).toMatchObject({ name: "Max", priceEur: 58, reservationQuota: null, restaurantLimit: 3 });
    expect(LOYALTY_ADDON.priceEur).toBe(5);
    expect(RESERVATION_PACK).toMatchObject({ size: 50, priceEur: 10 });
  });

  it("grants a grace of 20 % of the quota, at least 10", () => {
    expect(graceFor(50)).toBe(10);
    expect(graceFor(200)).toBe(40);
    expect(graceFor(20)).toBe(10);
    expect(graceFor(null)).toBe(0);
    expect(PLANS.starter.graceReservations).toBe(10);
    expect(PLANS.pro.graceReservations).toBe(40);
  });

  it("orders plans and falls back to Starter for unknown ids", () => {
    expect(comparePlans("starter", "pro")).toBeGreaterThan(0);
    expect(comparePlans("kette", "pro")).toBeLessThan(0);
    expect(comparePlans("pro", "pro")).toBe(0);
    expect(planOf("constructor").id).toBe("starter");
    expect(planOf(null).id).toBe("starter");
  });

  it("formats amounts the German way", () => {
    expect(formatEur(800)).toBe("8 €");
    expect(formatEur(850)).toBe("8,50 €");
  });
});

describe("billing calendar (Europe/Berlin)", () => {
  it("rolls the month over at midnight Berlin time, not UTC", () => {
    // 31.10.2026 is winter time (UTC+1): 22:59 UTC is 23:59 in Berlin.
    expect(billingPeriodFor(utc("2026-10-31T22:59:59"))).toBe("2026-10-01");
    expect(billingPeriodFor(utc("2026-10-31T23:00:00"))).toBe("2026-11-01");
    // 30.06. is summer time (UTC+2): 21:59 UTC is 23:59 in Berlin.
    expect(billingPeriodFor(utc("2026-06-30T21:59:59"))).toBe("2026-06-01");
    expect(billingPeriodFor(utc("2026-06-30T22:00:00"))).toBe("2026-07-01");
    // New Year.
    expect(billingPeriodFor(utc("2026-12-31T22:59:59"))).toBe("2026-12-01");
    expect(billingPeriodFor(utc("2026-12-31T23:00:00"))).toBe("2027-01-01");
  });

  it("knows the next period and when the quota resets", () => {
    expect(nextBillingPeriod("2026-12-01")).toBe("2027-01-01");
    expect(billingPeriodResetAt("2026-10-01").toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(billingPeriodResetAt("2026-06-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });

  it("ends a trial at 23:59:59 Berlin time on day 14, whatever the signup minute", () => {
    // Signed up 08.10. 19:40 Berlin (17:40 UTC, summer time).
    const end = trialEndFor(utc("2026-10-08T17:40:00"));
    // 22.10. 23:59:59.999 Berlin = 21:59:59.999 UTC.
    expect(end.toISOString()).toBe("2026-10-22T21:59:59.999Z");
    // Signed up just after midnight Berlin on the same day: same end.
    expect(trialEndFor(utc("2026-10-07T22:00:01")).toISOString()).toBe("2026-10-22T21:59:59.999Z");
    // Across the switch to winter time (25.10.2026): still 23:59:59 local.
    expect(trialEndFor(utc("2026-10-20T10:00:00")).toISOString()).toBe("2026-11-03T22:59:59.999Z");
  });

  it("counts Berlin calendar days and formats dates in Berlin time", () => {
    expect(berlinDaysBetween(utc("2026-10-18T09:00:00"), utc("2026-10-22T21:59:59"))).toBe(4);
    expect(berlinDaysBetween(utc("2026-10-22T08:00:00"), utc("2026-10-22T21:59:59"))).toBe(0);
    expect(formatBerlinDate(utc("2026-10-22T21:59:59"))).toBe("22.10.2026");
    expect(formatBerlinDate(utc("2026-10-22T22:00:00"))).toBe("23.10.2026");
  });
});

describe("billing state: transitions happen by the clock, not by a cron", () => {
  const trialEnd = utc("2026-10-22T21:59:59.999"); // 23:59:59 Berlin

  it("ends no trial while nobody can pay, and none sooner than 14 days after the start of billing", () => {
    const ended = { stripeSubscriptionId: null, stripeSubscriptionStatus: null, trialEndsAt: trialEnd };
    // As the clock finds it, and as the cron wrote it down.
    const rows = [
      org({ ...ended, billingStatus: "trialing" }),
      org({ ...ended, billingStatus: "paused", pausedReason: "trial_expired", pausedAt: trialEnd }),
    ];
    const at = (iso: string) => rows.map((row) => resolveBillingState(row, utc(iso)));
    const running = { status: "trialing", serviceActive: true, pausedAt: null, pausedReason: null };
    vi.stubEnv("PLATZEO_TEST_BUILD", "");
    vi.stubEnv("BILLING_STARTS_ON", "2026-12-01");
    try {
      for (const state of at("2027-06-01T12:00:00")) expect(state).toMatchObject({ ...running, trialEndsAt: null });

      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
      const end = utc("2026-12-15T22:59:59.999");
      for (const state of at("2026-11-20T12:00:00")) expect(state).toMatchObject({ ...running, trialEndsAt: end });
      for (const state of at("2026-12-15T22:59:59")) expect(state).toMatchObject({ ...running, trialEndsAt: end });
      for (const state of at("2026-12-15T23:00:00")) {
        expect(state).toMatchObject({ status: "paused", pausedReason: "trial_expired", serviceActive: false });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a trial running until 23:59:59 Berlin and pauses it a moment later", () => {
    const row = org({
      billingStatus: "trialing",
      trialEndsAt: trialEnd,
      stripeSubscriptionId: null,
      stripeSubscriptionStatus: null,
    });
    const before = resolveBillingState(row, utc("2026-10-22T21:59:59"));
    expect(before).toMatchObject({ status: "trialing", serviceActive: true, pausedAt: null });

    const after = resolveBillingState(row, utc("2026-10-22T22:00:00"));
    expect(after).toMatchObject({
      status: "paused",
      storedStatus: "trialing",
      pausedReason: "trial_expired",
      serviceActive: false,
    });
    expect(after.pausedAt).toEqual(trialEnd);
  });

  it("gives 14 days of full service after a failed payment, then pauses", () => {
    const since = utc("2026-10-01T08:00:00");
    const row = org({ billingStatus: "past_due", stripeSubscriptionStatus: "past_due", pastDueSince: since });
    const day13 = resolveBillingState(row, utc("2026-10-14T08:00:00"));
    expect(day13).toMatchObject({ status: "past_due", serviceActive: true });
    expect(day13.pausesAt?.toISOString()).toBe("2026-10-15T08:00:00.000Z");

    const day14 = resolveBillingState(row, utc("2026-10-15T08:00:00"));
    expect(day14).toMatchObject({ status: "paused", pausedReason: "payment_failed", serviceActive: false });
    expect(day14.pausedAt?.toISOString()).toBe("2026-10-15T08:00:00.000Z");
  });

  it("applies a scheduled downgrade from its date", () => {
    const row = org({ plan: "pro", pendingPlan: "starter", pendingPlanFrom: utc("2026-11-01T00:00:00") });
    expect(resolveBillingState(row, utc("2026-10-31T23:59:59"))).toMatchObject({
      plan: PLANS.pro,
      pendingPlan: "starter",
    });
    expect(resolveBillingState(row, utc("2026-11-01T00:00:00"))).toMatchObject({
      plan: PLANS.starter,
      pendingPlan: null,
    });
  });

  it("treats exempt organisations as in service whatever their status", () => {
    const row = org({
      billingExempt: true,
      billingStatus: "trialing",
      trialEndsAt: utc("2020-01-01T00:00:00"),
      stripeSubscriptionId: null,
    });
    expect(resolveBillingState(row, NOW)).toMatchObject({ exempt: true, serviceActive: true });
  });

  it("knows a live subscription from an ended or unfinished one", () => {
    expect(resolveBillingState(org(), NOW).hasLiveSubscription).toBe(true);
    expect(resolveBillingState(org({ stripeSubscriptionStatus: "past_due" }), NOW).hasLiveSubscription).toBe(true);
    expect(resolveBillingState(org({ stripeSubscriptionStatus: "canceled" }), NOW).hasLiveSubscription).toBe(false);
    expect(resolveBillingState(org({ stripeSubscriptionStatus: "incomplete" }), NOW).hasLiveSubscription).toBe(false);
    expect(resolveBillingState(org({ stripeSubscriptionId: null }), NOW).hasLiveSubscription).toBe(false);
  });
});

describe("quota phases: plan, pack credits, above the limit, closed", () => {
  const starter = (extra: Partial<OrganisationRow> = {}) => resolveBillingState(org(extra), NOW);
  const usage = (used: number, overage = 0) => ({ period: "2026-10-01", used, packUsed: 0, overage });

  it("stays in the plan up to the quota (49 and 50 of 50)", () => {
    expect(quotaStatus(starter(), usage(48))).toMatchObject({ phase: "plan", planLeft: 2 });
    expect(quotaStatus(starter(), usage(49))).toMatchObject({ phase: "plan", planLeft: 1 });
  });

  it("uses pack credits once the quota is full (reservation 51)", () => {
    expect(quotaStatus(starter({ packCredits: 3 }), usage(50))).toMatchObject({ phase: "pack", packCredits: 3 });
  });

  /** A finished month, 13 above the quota unless said otherwise. */
  const month = (values: Partial<PastMonth> = {}): PastMonth => ({ quota: 50, counted: 63, credits: 0, ...values });
  const phaseAfter = (before: PastMonth[], state = starter(), now = usage(50, 500)) => quotaStatus(state, { ...now, before }).phase;

  it("lets guests book without an end in the first and second month above the limit, and closes in the third", () => {
    expect(quotaStatus(starter(), usage(50, 13))).toMatchObject({ phase: "over", used: 63, over: 13, monthsOver: 0 });
    expect(phaseAfter([])).toBe("over");
    expect(phaseAfter([month()])).toBe("over");
    expect(phaseAfter([month(), month()])).toBe("stopped");
    // Before it closes, the grace: ten on Starter.
    const third = (overage: number) => quotaStatus(starter(), { ...usage(50, overage), before: [month(), month()] });
    expect(third(0)).toMatchObject({ phase: "grace", graceLeft: 10 });
    expect(third(9)).toMatchObject({ phase: "grace", graceLeft: 1 });
    expect(third(10)).toMatchObject({ phase: "stopped", graceLeft: 0 });
    // One above is enough for a month to count, whether or not the grace was used up.
    expect(phaseAfter([month({ counted: 51 }), month({ counted: 51 })])).toBe("stopped");
  });

  it("starts anew after a month at or below the limit, and after a month nobody counted", () => {
    expect(phaseAfter([month({ counted: 50 }), month()])).toBe("over");
    expect(phaseAfter([month(), month({ counted: 49 })])).toBe("over");
    expect(phaseAfter([month({ quota: null, counted: 0 }), month()])).toBe("over");
  });

  it("counts a month as covered by the pack credits it had left, and reopens with a new pack", () => {
    expect(phaseAfter([month({ credits: 13 }), month()])).toBe("over");
    expect(phaseAfter([month({ credits: 12 }), month()])).toBe("stopped");
    expect(phaseAfter([month(), month()], starter({ packCredits: 50 }))).toBe("pack");
  });

  it("starts anew on a higher plan, not on a lower one", () => {
    const pro = starter({ plan: "pro" });
    expect(phaseAfter([month(), month()], pro, usage(200, 500))).toBe("over");
    expect(phaseAfter([month({ quota: 200, counted: 210 }), month()], pro, usage(200, 500))).toBe("over");
    const onPro = month({ quota: 200, counted: 210 });
    expect(phaseAfter([onPro, onPro])).toBe("stopped");
    // Raised in between and lowered again: the month before the raise is out.
    expect(phaseAfter([onPro, month()])).toBe("over");
  });

  it("has no free place while others are above the quota", () => {
    // Five of the plan were cancelled, 13 above it still count.
    expect(quotaStatus(starter(), usage(45, 13))).toMatchObject({ phase: "over", used: 58, planLeft: 0 });
  });

  it("does not meter the trial, Max or exempt organisations", () => {
    const trial = starter({ billingStatus: "trialing", trialEndsAt: utc("2026-12-01T00:00:00") });
    expect(isMetered(trial)).toBe(false);
    expect(isMetered(starter({ plan: "kette" }))).toBe(false);
    expect(isMetered(starter({ billingExempt: true }))).toBe(false);
    expect(isMetered(starter())).toBe(true);
    expect(quotaStatus(trial, usage(500)).phase).toBe("unmetered");
  });
});

describe("booking gate", () => {
  const active = resolveBillingState(org(), NOW);
  const above = { quota: 50, counted: 51, credits: 0 };
  const full = { period: "2026-10-01", used: 50, packUsed: 0, overage: 10, before: [above, above] };

  it("is open for a restaurant in service with quota left", () => {
    expect(bookingGate(openRestaurant, active, { period: "2026-10-01", used: 49, packUsed: 0, overage: 0 })).toEqual({ open: true });
    expect(bookingGate(openRestaurant, active, null)).toEqual({ open: true });
  });

  it("names why it is closed (for the admin; guests never see this)", () => {
    const closed = (gate: ReturnType<typeof bookingGate>) => (gate.open ? null : gate.reason);
    expect(closed(bookingGate({ ...openRestaurant, bookingPageActive: false }, active, null))).toBe("restaurant_off");
    expect(closed(bookingGate({ ...openRestaurant, status: "suspended" }, active, null))).toBe("platform_lock");
    expect(closed(bookingGate({ ...openRestaurant, overPlanLimit: true }, active, null))).toBe("over_plan_limit");
    expect(closed(bookingGate(openRestaurant, active, full))).toBe("quota");
    const paused = resolveBillingState(org({ billingStatus: "cancelled", stripeSubscriptionStatus: "canceled" }), NOW);
    expect(closed(bookingGate(openRestaurant, paused, null))).toBe("paused");
  });

  it("keeps event signups and resource bookings open at a full quota, closed while paused", () => {
    expect(bookingGate(openRestaurant, active, full, "extra")).toEqual({ open: true });
    const paused = resolveBillingState(
      org({ billingStatus: "trialing", trialEndsAt: utc("2026-10-01T00:00:00"), stripeSubscriptionId: null }),
      NOW,
    );
    expect(bookingGate(openRestaurant, paused, null, "extra")).toEqual({ open: false, reason: "paused" });
    expect(bookingGate({ ...openRestaurant, status: "suspended" }, active, null, "extra").open).toBe(false);
  });

  it("never closes for exempt organisations, except by their own switch or a platform lock", () => {
    const exempt = resolveBillingState(org({ billingExempt: true, billingStatus: "cancelled" }), NOW);
    expect(bookingGate({ ...openRestaurant, overPlanLimit: true }, exempt, full)).toEqual({ open: true });
    expect(bookingGate({ ...openRestaurant, status: "suspended" }, exempt, null).open).toBe(false);
  });

  it("locks tenants out of the admin only for a platform lock", () => {
    expect(tenantLockout({ status: "suspended" })).toBe("platform_lock");
    expect(tenantLockout({ status: "active" })).toBeNull();
    expect(tenantLockout({ status: "setup" })).toBeNull();
  });
});

describe("staff entry while paused (7 days)", () => {
  const pausedAt = utc("2026-10-01T22:00:00");
  const paused = (now: Date) =>
    resolveBillingState(
      org({ billingStatus: "paused", pausedAt, pausedReason: "trial_expired", stripeSubscriptionId: null }),
      now,
    );

  it("allows new phone and walk-in reservations on day 7 and refuses them on day 8", () => {
    const day7 = utc("2026-10-08T21:59:59");
    const day8 = utc("2026-10-08T22:00:00");
    expect(staffMayCreate(paused(day7), day7)).toBe(true);
    expect(staffMayCreate(paused(day8), day8)).toBe(false);
    expect(tenantAccess(paused(day8), day8)).toMatchObject({ level: "paused", staffCreate: false });
    expect(tenantAccess(paused(day7), day7).staffCreateUntil?.toISOString()).toBe("2026-10-08T22:00:00.000Z");
  });

  it("never blocks staff while the organisation is in service, also at a full quota", () => {
    const active = resolveBillingState(org(), NOW);
    expect(tenantAccess(active, NOW)).toEqual({ level: "full", staffCreate: true, staffCreateUntil: null });
  });
});

describe("loyalty add-on", () => {
  it("is included in the trial and for exempt organisations", () => {
    const trial = resolveBillingState(
      org({ billingStatus: "trialing", trialEndsAt: utc("2026-12-01T00:00:00"), stripeSubscriptionId: null }),
      NOW,
    );
    expect(hasAddon(trial, "loyalty")).toBe(true);
    expect(hasAddon(resolveBillingState(org({ billingExempt: true }), NOW), "loyalty")).toBe(true);
  });

  it("needs the add-on on a paid plan", () => {
    expect(hasAddon(resolveBillingState(org(), NOW), "loyalty")).toBe(false);
    expect(hasAddon(resolveBillingState(org({ addonLoyalty: true }), NOW), "loyalty")).toBe(true);
  });

  it("runs to its end date, then allows redeeming for 90 days, then freezes", () => {
    const endsAt = utc("2026-11-01T00:00:00");
    const row = org({ addonLoyalty: true, addonLoyaltyEndedAt: endsAt });
    const at = (iso: string) => loyaltyAccess(resolveBillingState(row, utc(iso)), utc(iso));
    expect(at("2026-10-31T23:59:59")).toBe("full");
    expect(at("2026-11-01T00:00:00")).toBe("redeem_only");
    expect(at("2027-01-29T23:59:59")).toBe("redeem_only"); // day 89
    expect(at("2027-01-30T00:00:00")).toBe("frozen"); // day 90
  });

  it("is frozen for an organisation that never had it", () => {
    expect(loyaltyAccess(resolveBillingState(org(), NOW), NOW)).toBe("frozen");
  });

  it("allows redeeming for 90 days after the trial that included it", () => {
    const row = org({ trialEndsAt: utc("2026-09-01T00:00:00") });
    expect(loyaltyAccess(resolveBillingState(row, NOW), NOW)).toBe("redeem_only");
  });
});

describe("reading a Stripe subscription", () => {
  it("recognises prices by lookup key, pinned id or metadata", () => {
    expect(classifyPrice({ id: "price_x", lookup_key: "plan_pro_monthly" })).toEqual({ kind: "plan", plan: "pro" });
    expect(classifyPrice({ id: "price_x", lookup_key: "addon_loyalty_monthly" })).toEqual({ kind: "addon", addon: "loyalty" });
    expect(classifyPrice({ id: "price_x", lookup_key: "pack_reservations_50" })).toEqual({ kind: "pack" });
    expect(classifyPrice({ id: "price_x", metadata: { kind: "plan", plan: "kette" } })).toEqual({ kind: "plan", plan: "kette" });
    expect(classifyPrice({ id: "price_unknown", lookup_key: "something_else" })).toBeNull();
    expect(classifyPrice({ id: "price_x", metadata: { kind: "plan", plan: "constructor" } })).toBeNull();

    process.env.STRIPE_PRICE_STARTER = "price_pinned_starter";
    try {
      expect(classifyPrice({ id: "price_pinned_starter" })).toEqual({ kind: "plan", plan: "starter" });
    } finally {
      delete process.env.STRIPE_PRICE_STARTER;
    }
  });

  it("finds plan and add-on in any item order", () => {
    const addonFirst = snapshotOf(subscription({ plan: "pro", loyalty: true, loyaltyFirst: true }));
    expect(addonFirst).toMatchObject({ plan: "pro", hasLoyalty: true, status: "active" });
    const planOnly = snapshotOf(subscription({ plan: "starter" }));
    expect(planOnly).toMatchObject({ plan: "starter", hasLoyalty: false, loyaltyItemId: null });
  });

  it("reads the period end from the items and the organisation from metadata", () => {
    const snap = snapshotOf(
      subscription({ plan: "starter", orgId: "00000000-0000-4000-8000-000000000001", periodEnd: 1793491200 }),
    );
    expect(snap.periodEnd?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(snap.orgId).toBe("00000000-0000-4000-8000-000000000001");
    expect(snapshotOf(subscription({ plan: "starter", orgId: "not-a-uuid" })).orgId).toBeNull();
  });

  it("treats cancel_at_period_end and a fixed cancel date as cancelling", () => {
    expect(snapshotOf(subscription({ plan: "pro", cancelAtPeriodEnd: true })).cancelling).toBe(true);
    const fixed = snapshotOf(subscription({ plan: "pro", cancelAt: 1793491200 }));
    expect(fixed.cancelling).toBe(true);
    expect(fixed.periodEnd?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(snapshotOf(subscription({ plan: "pro" })).cancelling).toBe(false);
  });
});
