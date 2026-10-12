/**
 * The VAT rate on invoices (S3PR-02) and the founding-partner discount
 * (S3PR-03) in what the app asks Stripe to do. Run against the fake client
 * (tests/helpers/fake-stripe.ts); no network, no key.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { billing, createOrg, createTrialOrg, orgRow } from "../helpers/billing";
import { resetDb } from "../helpers/db";
import { FAKE_PRICE_IDS, createFakeStripe } from "../helpers/fake-stripe";

const DAY_MS = 86_400_000;
type Params = Record<string, unknown>;
const paramsOf = (call: { args: unknown[] } | undefined, index = 0) => (call?.args[index] ?? {}) as Params;

async function subscribedOrg(
  fake: ReturnType<typeof createFakeStripe>,
  plan: "starter" | "pro" | "kette",
  extra: Parameters<typeof createOrg>[0] = {},
) {
  const org = await createOrg({ plan, ...extra });
  fake.addSubscription({
    id: org.stripeSubscriptionId!,
    customer: org.stripeCustomerId!,
    orgId: org.id,
    plan,
    periodEnd: Math.floor((Date.now() + 20 * DAY_MS) / 1000),
  });
  return org;
}

beforeAll(async () => {
  await resetDb();
  billing.prices.clearPriceCache();
});

afterEach(() => {
  delete process.env.STRIPE_TAX_RATE_ID;
  delete process.env.STRIPE_COUPON_FOUNDING_PARTNER;
});

describe("the 19 % inclusive tax rate (S3PR-02)", () => {
  it("goes on the subscription checkout and the pack purchase when it is configured", async () => {
    process.env.STRIPE_TAX_RATE_ID = "txr_test_vat19";
    const fake = createFakeStripe();
    const trial = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: trial.id, plan: "pro" });
    expect(paramsOf(fake.callsTo("checkout.sessions.create")[0]).subscription_data).toEqual({
      metadata: { orgId: trial.id },
      default_tax_rates: ["txr_test_vat19"],
    });

    const paying = await subscribedOrg(fake, "starter");
    await billing.checkout.startPackCheckout(fake.client, { orgId: paying.id, quantity: 2 });
    const pack = paramsOf(fake.callsTo("checkout.sessions.create")[1]);
    expect(pack.line_items).toEqual([{ price: FAKE_PRICE_IDS.pack_reservations_50, quantity: 2, tax_rates: ["txr_test_vat19"] }]);
    // Never a discount on a pack.
    expect(pack).not.toHaveProperty("discounts");
  });

  it("is left out without the key, as before", async () => {
    const fake = createFakeStripe();
    const trial = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: trial.id, plan: "pro" });
    expect(paramsOf(fake.callsTo("checkout.sessions.create")[0]).subscription_data).toEqual({ metadata: { orgId: trial.id } });
  });

  it("is added to an older subscription with its next plan change", async () => {
    process.env.STRIPE_TAX_RATE_ID = "txr_test_vat19";
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "starter");
    await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "pro" });
    expect(paramsOf(fake.callsTo("subscriptions.update")[0], 1)).toMatchObject({ default_tax_rates: ["txr_test_vat19"] });
    expect(paramsOf(fake.callsTo("subscriptions.update")[0], 1)).not.toHaveProperty("discounts");
  });
});

describe("the founding-partner discount (S3PR-03)", () => {
  it("comes with the checkout of a founding partner, also without an env key", async () => {
    const fake = createFakeStripe();
    const partner = await createTrialOrg(new Date(Date.now() + DAY_MS), { foundingPartner: true });
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: partner.id, plan: "starter", loyalty: true });
    const session = paramsOf(fake.callsTo("checkout.sessions.create")[0]);
    expect(session.discounts).toEqual([{ coupon: "platzeo_founding_partner" }]);

    const other = await createTrialOrg(new Date(Date.now() + DAY_MS));
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: other.id, plan: "starter" });
    expect(paramsOf(fake.callsTo("checkout.sessions.create")[1])).not.toHaveProperty("discounts");
  });

  it("stays on the subscription through a plan change", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro", { foundingPartner: true });
    await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "kette" });
    expect(paramsOf(fake.callsTo("subscriptions.update")[0], 1)).toMatchObject({
      discounts: [{ coupon: "platzeo_founding_partner" }],
    });
  });

  it("previews the lower price of the new plan", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "kette", { foundingPartner: true });
    const down = await billing.checkout.previewPlanChange(fake.client, { orgId: org.id, plan: "pro" });
    expect(down.nextAmountCents).toBe(1960);
  });

  it("is put on a running subscription when the flag is set, and taken off when it is removed", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro");
    expect(await billing.checkout.setFoundingPartnerDiscount(fake.client, { orgId: org.id, enabled: true })).toEqual({
      subscriptionChanged: true,
    });
    expect(fake.callsTo("subscriptions.update")[0].args).toEqual([
      org.stripeSubscriptionId,
      { discounts: [{ coupon: "platzeo_founding_partner" }] },
    ]);
    await billing.checkout.setFoundingPartnerDiscount(fake.client, { orgId: org.id, enabled: false });
    expect(fake.callsTo("subscriptions.update")[1].args).toEqual([org.stripeSubscriptionId, { discounts: "" }]);
    // The subscription is still what it was.
    expect((await orgRow(org.id)).plan).toBe("pro");
  });

  it("calls Stripe not at all without a running subscription", async () => {
    const fake = createFakeStripe();
    const trial = await createTrialOrg(new Date(Date.now() + DAY_MS));
    expect(await billing.checkout.setFoundingPartnerDiscount(fake.client, { orgId: trial.id, enabled: true })).toEqual({
      subscriptionChanged: false,
    });
    expect(fake.calls).toEqual([]);
  });
});
