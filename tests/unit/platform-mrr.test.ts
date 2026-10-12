/**
 * The platform's monthly revenue counts what a founding partner pays
 * (S3B2-01): the plan 30 % less, the loyalty add-on and packs unchanged
 * (S3PR-03, the coupon applies to the plan products only).
 */
import { describe, expect, it, vi } from "vitest";

// The functions under test are pure; the module only imports the database.
vi.mock("@/lib/db", () => ({ db: {} }));

import { planOf, type PlanId } from "@/lib/billing/plans";
import { orphanBillingState, type BillingState } from "@/lib/billing/state";
import { subscriptionRevenue, summariseMrr } from "@/lib/platform/overview";

function paying(plan: PlanId, options: { foundingPartner?: boolean; addon?: boolean } = {}): BillingState {
  return {
    ...orphanBillingState(),
    orgId: `org-${plan}-${Math.random()}`,
    exempt: false,
    status: "active",
    storedStatus: "active",
    plan: planOf(plan),
    storedPlan: plan,
    hasLiveSubscription: true,
    stripeSubscriptionId: "sub_test",
    foundingPartner: options.foundingPartner ?? false,
    addonLoyalty: options.addon ?? false,
  };
}

describe("subscriptionRevenue", () => {
  it("counts a founding partner's plan 30 % less and the add-on in full", () => {
    // Max (kette) 58 € with the add-on of 5 €: 40,60 € + 5 €.
    expect(subscriptionRevenue(paying("kette", { foundingPartner: true, addon: true }))).toEqual({
      planCents: 4_060,
      addonCents: 500,
      totalCents: 4_560,
      foundingPartner: true,
    });
  });

  it("counts everybody else at the list price", () => {
    expect(subscriptionRevenue(paying("kette", { addon: true }))).toEqual({
      planCents: 5_800,
      addonCents: 500,
      totalCents: 6_300,
      foundingPartner: false,
    });
  });

  it("counts nothing for a founding partner that does not pay", () => {
    expect(subscriptionRevenue({ ...paying("pro", { foundingPartner: true }), status: "trialing" })).toBeNull();
    expect(subscriptionRevenue({ ...paying("pro", { foundingPartner: true }), exempt: true })).toBeNull();
  });
});

describe("summariseMrr", () => {
  it("adds the discounted plans to the MRR and to their plan, and counts the founding partners", () => {
    const mrr = summariseMrr([
      paying("pro", { foundingPartner: true }),
      paying("pro"),
      paying("kette", { foundingPartner: true, addon: true }),
      paying("starter"),
    ]);
    // 19,60 + 28 + 40,60 + 8 = 96,20 € plans, plus 5 € add-on.
    expect(mrr.planCents).toBe(9_620);
    expect(mrr.addonCents).toBe(500);
    expect(mrr.cents).toBe(10_120);
    expect(mrr.subscriptions).toBe(4);
    expect(mrr.foundingPartners).toBe(2);
    expect(mrr.byPlan.map((p) => [p.id, p.priceCents, p.subscriptions, p.foundingPartners, p.cents])).toEqual([
      ["starter", 800, 1, 0, 800],
      ["pro", 2_800, 2, 1, 4_760],
      ["kette", 5_800, 1, 1, 4_060],
    ]);
  });
});
