/**
 * What the app asks Stripe to do: checkout, packs, plan changes, add-on,
 * cancel, reactivate, portal. Run against a fake client that records every
 * call (tests/helpers/fake-stripe.ts); no network, no key.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  billing,
  createOrg,
  createOrgRestaurant,
  createTrialOrg,
  lockWaiters,
  orgRow,
} from "../helpers/billing";
import { db, resetDb, schema, sql } from "../helpers/db";
import { TEST_ORIGIN } from "../helpers/env";
import { FAKE_PRICE_IDS, StripeCardError, createFakeStripe } from "../helpers/fake-stripe";
import { clearInbox, waitForMail } from "../helpers/mailpit";

const DAY_MS = 86_400_000;
type Params = Record<string, unknown>;
const paramsOf = (call: { args: unknown[] } | undefined, index = 0) => (call?.args[index] ?? {}) as Params;

/** An organisation with a subscription that also exists in the fake. */
async function subscribedOrg(
  fake: ReturnType<typeof createFakeStripe>,
  plan: "starter" | "pro" | "kette" = "starter",
  extra: Parameters<typeof createOrg>[0] = {},
) {
  const org = await createOrg({ plan, ...extra });
  fake.addSubscription({
    id: org.stripeSubscriptionId!,
    customer: org.stripeCustomerId!,
    orgId: org.id,
    plan,
    loyalty: extra.addonLoyalty === true,
    periodEnd: Math.floor((Date.now() + 20 * DAY_MS) / 1000),
  });
  return org;
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
  billing.prices.clearPriceCache();
});

describe("starting a subscription", () => {
  it("creates one customer, then a checkout session with address, tax id and our own return URLs", async () => {
    const fake = createFakeStripe();
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    const result = await billing.checkout.startSubscriptionCheckout(fake.client, {
      orgId: org.id,
      plan: "pro",
      loyalty: true,
      userEmail: "inhaber@platzeo-test.example",
    });
    expect(result.url).toMatch(/^https:\/\/checkout\.stripe\.test\//);

    const customer = fake.callsTo("customers.create");
    expect(customer).toHaveLength(1);
    expect(paramsOf(customer[0])).toMatchObject({ name: org.name, email: org.billingEmail, metadata: { orgId: org.id } });
    expect(paramsOf(customer[0], 1)).toEqual({ idempotencyKey: `platzeo-customer-${org.id}` });
    const stored = (await orgRow(org.id)).stripeCustomerId;
    expect(stored).toMatch(/^cus_fake_/);

    const session = paramsOf(fake.callsTo("checkout.sessions.create")[0]);
    expect(session).toMatchObject({
      mode: "subscription",
      customer: stored,
      line_items: [
        { price: FAKE_PRICE_IDS.plan_pro_monthly, quantity: 1 },
        { price: FAKE_PRICE_IDS.addon_loyalty_monthly, quantity: 1 },
      ],
      client_reference_id: org.id,
      metadata: { kind: "subscription", orgId: org.id },
      subscription_data: { metadata: { orgId: org.id } },
      billing_address_collection: "required",
      tax_id_collection: { enabled: true },
      locale: "de",
      success_url: `${TEST_ORIGIN}/admin/billing?checkout=success`,
      cancel_url: `${TEST_ORIGIN}/admin/billing?checkout=cancelled`,
    });
    // VAT is an open decision: automatic tax stays off.
    expect(session).not.toHaveProperty("automatic_tax");
    expect(session).not.toHaveProperty("discounts");

    // A second click reuses the customer.
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "pro" });
    expect(fake.callsTo("customers.create")).toHaveLength(1);
  });

  it("refuses a second subscription without calling Stripe", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake);
    await expect(
      billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "kette" }),
    ).rejects.toMatchObject({ code: "subscription_exists", status: 409 });
    expect(fake.calls).toEqual([]);
  });

  it("refuses when Stripe already has a subscription the webhook has not delivered yet", async () => {
    const fake = createFakeStripe();
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS), { stripeCustomerId: "cus_known" });
    fake.addSubscription({ id: "sub_not_delivered", customer: "cus_known", plan: "starter", status: "active" });
    await expect(
      billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "pro" }),
    ).rejects.toMatchObject({ code: "subscription_exists" });
    expect(fake.callsTo("checkout.sessions.create")).toEqual([]);
  });

  it("closes a checkout that is still open before it starts a new one", async () => {
    const fake = createFakeStripe();
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS), { stripeCustomerId: "cus_two_tabs" });
    fake.openSessions = [
      { id: "cs_open_subscription", mode: "subscription" },
      { id: "cs_open_pack", mode: "payment" },
    ];
    await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "starter" });
    expect(fake.callsTo("checkout.sessions.expire").map((c) => c.args[0])).toEqual(["cs_open_subscription"]);
    expect(fake.callsTo("checkout.sessions.create")).toHaveLength(1);
  });

  it("is reachable after the trial and after a cancellation, and refuses unknown plans and exempt organisations", async () => {
    const fake = createFakeStripe();
    const expired = await createTrialOrg(new Date(Date.now() - 5 * DAY_MS));
    const cancelled = await createOrg({
      billingStatus: "cancelled",
      stripeCustomerId: "cus_back_again",
      stripeSubscriptionId: "sub_ended",
      stripeSubscriptionStatus: "canceled",
    });
    for (const org of [expired, cancelled]) {
      await expect(billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "starter" })).resolves.toHaveProperty("url");
    }
    for (const plan of ["max", "constructor", "", null, 3, {}]) {
      await expect(billing.checkout.startSubscriptionCheckout(fake.client, { orgId: expired.id, plan })).rejects.toMatchObject({ code: "invalid_plan", status: 400 });
    }
    const exempt = await createOrg({ billingExempt: true, billingStatus: "trialing" });
    await expect(billing.checkout.startSubscriptionCheckout(fake.client, { orgId: exempt.id, plan: "starter" })).rejects.toMatchObject({ code: "billing_exempt" });
  });

  it("applies the founding-partner coupon when one is configured", async () => {
    const fake = createFakeStripe();
    const org = await createTrialOrg(new Date(Date.now() + DAY_MS), { foundingPartner: true });
    process.env.STRIPE_COUPON_FOUNDING_PARTNER = "founding_partner";
    try {
      await billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "starter" });
    } finally {
      delete process.env.STRIPE_COUPON_FOUNDING_PARTNER;
    }
    expect(paramsOf(fake.callsTo("checkout.sessions.create")[0])).toMatchObject({ discounts: [{ coupon: "founding_partner" }] });
  });
});

describe("buying reservation packs", () => {
  it("starts a one-time payment that carries the organisation and quantity to the charge", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake);
    await billing.checkout.startPackCheckout(fake.client, { orgId: org.id, quantity: 3 });
    const metadata = { kind: "pack", orgId: org.id, quantity: "3" };
    expect(paramsOf(fake.callsTo("checkout.sessions.create")[0])).toMatchObject({
      mode: "payment",
      customer: org.stripeCustomerId,
      line_items: [{ price: FAKE_PRICE_IDS.pack_reservations_50, quantity: 3 }],
      metadata,
      payment_intent_data: { metadata },
      success_url: `${TEST_ORIGIN}/admin/billing?pack=success`,
    });
  });

  it("needs an active subscription on a plan with a quota", async () => {
    const fake = createFakeStripe();
    const cases: [Parameters<typeof createOrg>[0], unknown, string][] = [
      [{ billingStatus: "trialing", trialEndsAt: new Date(Date.now() + DAY_MS) }, 1, "no_subscription"],
      [{ billingStatus: "cancelled" }, 1, "no_subscription"],
      [{ plan: "kette" }, 1, "plan_unlimited"],
      [{ billingExempt: true }, 1, "billing_exempt"],
      [{}, 0, "invalid_quantity"],
      [{}, 11, "invalid_quantity"],
      [{}, 1.5, "invalid_quantity"],
      [{}, "viele", "invalid_quantity"],
    ];
    for (const [overrides, quantity, code] of cases) {
      const org = await createOrg(overrides);
      await expect(billing.checkout.startPackCheckout(fake.client, { orgId: org.id, quantity }), code).rejects.toMatchObject({ code });
    }
    expect(fake.callsTo("checkout.sessions.create")).toEqual([]);
  });
});

describe("changing the plan", () => {
  it("previews an upgrade from Stripe's invoice preview and a downgrade without one", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro");
    await createOrgRestaurant(org.id);
    await createOrgRestaurant(org.id);
    fake.previewAmountDue = 1935;

    const up = await billing.checkout.previewPlanChange(fake.client, { orgId: org.id, plan: "kette" });
    expect(up).toMatchObject({ kind: "upgrade", from: "pro", to: "kette", dueNowCents: 1935, currency: "eur", nextAmountCents: 5800 });
    expect(paramsOf(fake.callsTo("invoices.createPreview")[0])).toMatchObject({
      subscription: org.stripeSubscriptionId,
      subscription_details: {
        items: [{ id: `si_plan_${org.stripeSubscriptionId}`, price: FAKE_PRICE_IDS.plan_kette_monthly }],
        proration_behavior: "always_invoice",
      },
    });

    const down = await billing.checkout.previewPlanChange(fake.client, { orgId: org.id, plan: "starter" });
    expect(down).toMatchObject({ kind: "downgrade", dueNowCents: null, nextAmountCents: 800, restaurantCount: 2, restaurantLimit: 1 });
    expect(down.effectiveAt).toBeTruthy();
    expect(fake.callsTo("invoices.createPreview")).toHaveLength(1);
    // A preview changes nothing.
    expect(fake.callsTo("subscriptions.update")).toEqual([]);
    expect((await orgRow(org.id)).plan).toBe("pro");
  });

  it("upgrades at once with an immediate prorated invoice", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "starter");
    const result = await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "pro" });
    expect(result).toMatchObject({ kind: "upgrade" });
    expect(fake.callsTo("subscriptions.update")).toHaveLength(1);
    expect(paramsOf(fake.callsTo("subscriptions.update")[0], 1)).toEqual({
      items: [{ id: `si_plan_${org.stripeSubscriptionId}`, price: FAKE_PRICE_IDS.plan_pro_monthly }],
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    // Applied locally from the response, without waiting for the webhook.
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", pendingPlan: null });
    await waitForMail({ to: org.billingEmail, subject: "Ihr Tarif wurde geändert: Pro" });
  });

  it("changes nothing when the card is declined on an upgrade", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "starter");
    fake.failNext("subscriptions.update", new StripeCardError("Your card was declined."));
    const error = await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "pro" }).catch((e) => e);
    const response = billing.errors.billingErrorResponse(error);
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: "payment_declined" });
    expect((await orgRow(org.id)).plan).toBe("starter");
  });

  it("schedules a downgrade for the period end and remembers which restaurants stay", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro");
    const a = await createOrgRestaurant(org.id);
    const b = await createOrgRestaurant(org.id);
    const other = await createOrgRestaurant((await createOrg()).id);

    const result = await billing.checkout.changePlan(fake.client, {
      orgId: org.id,
      plan: "starter",
      // An id of someone else's restaurant is dropped.
      keepRestaurantIds: [b.restaurant.id, other.restaurant.id, 7],
    });
    expect(result.kind).toBe("downgrade");
    expect(paramsOf(fake.callsTo("subscriptions.update")[0], 1)).toEqual({
      items: [{ id: `si_plan_${org.stripeSubscriptionId}`, price: FAKE_PRICE_IDS.plan_starter_monthly }],
      proration_behavior: "none",
    });
    const row = await orgRow(org.id);
    expect(row).toMatchObject({ plan: "pro", pendingPlan: "starter", pendingKeepRestaurants: [b.restaurant.id] });
    expect(result.effectiveAt).toBe(row.pendingPlanFrom?.toISOString());
    // Both restaurants stay online until then.
    const rows = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
    expect(rows.map((r) => r.overPlanLimit)).toEqual([false, false]);
    expect(rows.map((r) => r.id).sort()).toEqual([a.restaurant.id, b.restaurant.id].sort());

    // Choosing the current plan again takes the downgrade back.
    const back = await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "pro" });
    expect(back.kind).toBe("same");
    expect(paramsOf(fake.callsTo("subscriptions.update")[1], 1)).toMatchObject({
      items: [{ price: FAKE_PRICE_IDS.plan_pro_monthly }],
      proration_behavior: "none",
    });
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", pendingPlan: null, pendingPlanFrom: null });
  });

  it("refuses the choice of restaurants when the downgrade takes effect at the same moment", async () => {
    const org = await createOrg({
      plan: "pro",
      pendingPlan: "starter",
      pendingPlanFrom: new Date(Date.now() + DAY_MS),
    });
    const { restaurant } = await createOrgRestaurant(org.id);
    let choice: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      // What the cron does: lock, apply, clear.
      await tx`select id from organisations where id = ${org.id} for update`;
      choice = billing.checkout
        .setDowngradeKeepChoice(org.id, [restaurant.id])
        .catch((err) => err);
      await expect.poll(lockWaiters, { interval: 20, timeout: 10_000 }).toBe(1);
      await tx`update organisations set plan = 'starter', pending_plan = null, pending_plan_from = null where id = ${org.id}`;
    });
    expect(await choice).toMatchObject({ code: "no_pending_downgrade" });
    expect((await orgRow(org.id)).pendingKeepRestaurants).toBeNull();
  });

  it("puts the paid plan back before it upgrades over a pending downgrade", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro");
    await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "starter" });
    await billing.checkout.changePlan(fake.client, { orgId: org.id, plan: "kette" });
    const updates = fake.callsTo("subscriptions.update").map((c) => paramsOf(c, 1));
    expect(updates.map((u) => [(u.items as { price: string }[])[0].price, u.proration_behavior])).toEqual([
      [FAKE_PRICE_IDS.plan_starter_monthly, "none"],
      [FAKE_PRICE_IDS.plan_pro_monthly, "none"],
      [FAKE_PRICE_IDS.plan_kette_monthly, "always_invoice"],
    ]);
    expect(await orgRow(org.id)).toMatchObject({ plan: "kette", pendingPlan: null });
  });

  it("needs a subscription, and refuses while it is cancelled to the period end", async () => {
    const fake = createFakeStripe();
    const trial = await createTrialOrg(new Date(Date.now() + DAY_MS));
    await expect(billing.checkout.changePlan(fake.client, { orgId: trial.id, plan: "pro" })).rejects.toMatchObject({ code: "no_subscription" });
    const cancelling = await subscribedOrg(fake, "starter", { cancelAtPeriodEnd: true });
    await expect(billing.checkout.changePlan(fake.client, { orgId: cancelling.id, plan: "pro" })).rejects.toMatchObject({ code: "subscription_cancelling" });
    expect(fake.callsTo("subscriptions.update")).toEqual([]);
  });
});

describe("loyalty add-on", () => {
  it("adds the item with proration and removes it to the end of the paid period", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "starter");

    const on = await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: true });
    expect(on).toEqual({ enabled: true, endsAt: null });
    expect(paramsOf(fake.callsTo("subscriptionItems.create")[0])).toEqual({
      subscription: org.stripeSubscriptionId,
      price: FAKE_PRICE_IDS.addon_loyalty_monthly,
      quantity: 1,
      proration_behavior: "create_prorations",
    });
    expect(await orgRow(org.id)).toMatchObject({ addonLoyalty: true, addonLoyaltyEndedAt: null, plan: "starter" });
    // Asking again does not add a second item.
    await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: true });
    expect(fake.callsTo("subscriptionItems.create")).toHaveLength(1);

    const off = await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: false });
    expect(fake.callsTo("subscriptionItems.del")[0].args).toEqual([
      `si_loyalty_${org.stripeSubscriptionId}`,
      { proration_behavior: "none" },
    ]);
    expect(off.enabled).toBe(false);
    const row = await orgRow(org.id);
    // Still usable until the period ends.
    expect(row.addonLoyalty).toBe(true);
    expect(off.endsAt).toBe(row.addonLoyaltyEndedAt?.toISOString());
    expect(row.addonLoyaltyEndedAt!.getTime()).toBeGreaterThan(Date.now());
    expect(billing.gate.hasAddon(billing.state.resolveBillingState(row), "loyalty")).toBe(true);
  });

  it("continues a cancelled add-on without billing the running period a second time", async () => {
    // Found in the Stripe test pass: book, cancel and book again put the
    // prorated amount for the same period on the next invoice twice.
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "starter");
    await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: true });
    await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: false });

    const again = await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: true });
    expect(again).toEqual({ enabled: true, endsAt: null });
    const creates = fake.callsTo("subscriptionItems.create").map((call) => paramsOf(call).proration_behavior);
    expect(creates).toEqual(["create_prorations", "none"]);
    expect(await orgRow(org.id)).toMatchObject({ addonLoyalty: true, addonLoyaltyEndedAt: null });

    // Once the paid time is over, booking it is a new purchase and prorated.
    await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: false });
    await db
      .update(schema.organisations)
      .set({ addonLoyaltyEndedAt: new Date(Date.now() - DAY_MS) })
      .where(eq(schema.organisations.id, org.id));
    await billing.checkout.setLoyaltyAddon(fake.client, { orgId: org.id, enabled: true });
    expect(paramsOf(fake.callsTo("subscriptionItems.create")[2]).proration_behavior).toBe("create_prorations");
  });
});

describe("cancel, reactivate, portal", () => {
  it("cancels to the period end and takes the cancellation back", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake, "pro");
    const cancelled = await billing.checkout.cancelSubscription(fake.client, { orgId: org.id });
    expect(fake.callsTo("subscriptions.update")[0].args).toEqual([org.stripeSubscriptionId, { cancel_at_period_end: true }]);
    const row = await orgRow(org.id);
    expect(row).toMatchObject({ billingStatus: "active", cancelAtPeriodEnd: true });
    expect(cancelled.endsAt).toBe(row.currentPeriodEnd?.toISOString());
    await waitForMail({ to: org.billingEmail, subject: "Kündigung bestätigt" });

    const back = await billing.checkout.reactivateSubscription(fake.client, { orgId: org.id });
    expect(back).toEqual({ reactivated: true, needsCheckout: false });
    expect(fake.callsTo("subscriptions.update")[1].args).toEqual([org.stripeSubscriptionId, { cancel_at_period_end: false }]);
    expect((await orgRow(org.id)).cancelAtPeriodEnd).toBe(false);
  });

  it("points to a new checkout once the subscription has ended", async () => {
    const fake = createFakeStripe();
    const org = await createOrg({ billingStatus: "cancelled", stripeSubscriptionId: "sub_gone", stripeSubscriptionStatus: "canceled" });
    expect(await billing.checkout.reactivateSubscription(fake.client, { orgId: org.id })).toEqual({ reactivated: false, needsCheckout: true });
    expect(fake.calls).toEqual([]);
  });

  it("opens the portal for the organisation's customer with our return URL", async () => {
    const fake = createFakeStripe();
    const org = await subscribedOrg(fake);
    process.env.STRIPE_PORTAL_CONFIGURATION = "bpc_test_limited";
    try {
      expect(await billing.checkout.createPortalSession(fake.client, { orgId: org.id })).toEqual({ url: "https://billing.stripe.test/session" });
    } finally {
      delete process.env.STRIPE_PORTAL_CONFIGURATION;
    }
    expect(paramsOf(fake.callsTo("billingPortal.sessions.create")[0])).toEqual({
      customer: org.stripeCustomerId,
      return_url: `${TEST_ORIGIN}/admin/billing`,
      locale: "de",
      configuration: "bpc_test_limited",
    });
    const none = await createTrialOrg(new Date(Date.now() + DAY_MS));
    await expect(billing.checkout.createPortalSession(fake.client, { orgId: none.id })).rejects.toMatchObject({ code: "no_customer" });
  });
});

describe("a paid checkout whose webhook has not arrived", () => {
  // Found in the Stripe test pass: after paying, the organisation stayed on
  // its trial until the webhook came, and a new checkout was refused because
  // Stripe already had the subscription. With the webhook lost, a dead end.
  async function paidButUnlinked(fake: ReturnType<typeof createFakeStripe>) {
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    const customer = `cus_unlinked_${org.id.slice(0, 8)}`;
    await db.update(schema.organisations).set({ stripeCustomerId: customer }).where(eq(schema.organisations.id, org.id));
    const subId = `sub_unlinked_${org.id.slice(0, 8)}`;
    fake.addSubscription({ id: subId, customer, orgId: org.id, plan: "pro", loyalty: true });
    return { org, subId };
  }

  it("is taken over when the owner returns to the billing page", async () => {
    const fake = createFakeStripe();
    const { org, subId } = await paidButUnlinked(fake);

    expect(await billing.checkout.refreshSubscription(fake.client, org.id)).toBe(true);
    expect(await orgRow(org.id)).toMatchObject({
      billingStatus: "active",
      plan: "pro",
      addonLoyalty: true,
      stripeSubscriptionId: subId,
      stripeSubscriptionStatus: "active",
    });
    await waitForMail({ to: org.billingEmail, subject: "Ihr Abonnement ist aktiv" });

    // With the subscription on record it is read by id, as before.
    await billing.checkout.refreshSubscription(fake.client, org.id);
    expect(fake.callsTo("subscriptions.list")).toHaveLength(1);
    expect(fake.callsTo("subscriptions.retrieve").map((c) => c.args[0])).toEqual([subId]);
  });

  it("is taken over when the owner tries to book again, and the nightly job finds it too", async () => {
    const fake = createFakeStripe();
    const { org, subId } = await paidButUnlinked(fake);
    await expect(
      billing.checkout.startSubscriptionCheckout(fake.client, { orgId: org.id, plan: "starter" }),
    ).rejects.toMatchObject({ code: "subscription_exists" });
    expect(fake.callsTo("checkout.sessions.create")).toEqual([]);
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", plan: "pro", stripeSubscriptionId: subId });

    const other = await paidButUnlinked(fake);
    // (Other tests' organisations are still in the database; only this one counts.)
    await billing.cron.runBillingNightly(new Date(), fake.client);
    expect(await orgRow(other.org.id)).toMatchObject({ billingStatus: "active", stripeSubscriptionId: other.subId });
  });

  it("the nightly job takes over a new subscription of an organisation that was cancelled before (S2CC-1)", async () => {
    const fake = createFakeStripe();
    // The first subscription ended; a new checkout was paid, none of its
    // events arrived and the owner did not come back to the billing page.
    const org = await createOrg({
      billingStatus: "cancelled",
      stripeSubscriptionId: "sub_ended_before",
      stripeSubscriptionStatus: "canceled",
    });
    const customer = `cus_again_${org.id.slice(0, 8)}`;
    await db.update(schema.organisations).set({ stripeCustomerId: customer }).where(eq(schema.organisations.id, org.id));
    const subId = `sub_again_${org.id.slice(0, 8)}`;
    fake.addSubscription({ id: subId, customer, orgId: org.id, plan: "starter" });
    // Cancelled, with a customer, and nothing new at Stripe: stays as it is.
    const quiet = await createOrg({
      billingStatus: "cancelled",
      stripeSubscriptionId: "sub_quiet_before",
      stripeSubscriptionStatus: "canceled",
    });
    await db
      .update(schema.organisations)
      .set({ stripeCustomerId: `cus_quiet_${quiet.id.slice(0, 8)}` })
      .where(eq(schema.organisations.id, quiet.id));

    await billing.cron.runBillingNightly(new Date(), fake.client);
    expect(await orgRow(org.id)).toMatchObject({
      billingStatus: "active",
      plan: "starter",
      stripeSubscriptionId: subId,
      stripeSubscriptionStatus: "active",
    });
    expect(await orgRow(quiet.id)).toMatchObject({
      billingStatus: "cancelled",
      stripeSubscriptionId: "sub_quiet_before",
      stripeSubscriptionStatus: "canceled",
    });
    // The ended subscription itself is not asked for again.
    expect(fake.callsTo("subscriptions.retrieve").map((c) => c.args[0])).not.toContain("sub_quiet_before");
  });

  it("changes nothing when the customer has no live subscription at Stripe", async () => {
    const fake = createFakeStripe();
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    await db.update(schema.organisations).set({ stripeCustomerId: "cus_nothing_yet" }).where(eq(schema.organisations.id, org.id));
    expect(await billing.checkout.refreshSubscription(fake.client, org.id)).toBe(false);
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "trialing", stripeSubscriptionId: null });

    const ended = await createOrg({ billingStatus: "cancelled", stripeSubscriptionId: "sub_over", stripeSubscriptionStatus: "canceled" });
    expect(await billing.checkout.refreshSubscription(fake.client, ended.id)).toBe(false);
    expect(fake.callsTo("subscriptions.retrieve")).toEqual([]);
  });
});

describe("reconcile", () => {
  it("re-reads every live subscription from Stripe and corrects local state", async () => {
    // Only the organisations of this test: the job walks through all of them.
    await resetDb();
    const fake = createFakeStripe();
    // The webhook for an upgrade to Max never arrived.
    const org = await subscribedOrg(fake, "starter");
    fake.addSubscription({ ...fake.subscriptionState(org.stripeSubscriptionId!)!, id: org.stripeSubscriptionId!, plan: "kette" });
    const ended = await createOrg({ billingStatus: "cancelled", stripeSubscriptionId: "sub_ended_long_ago", stripeSubscriptionStatus: "canceled" });

    const report = await billing.cron.runBillingNightly(new Date(), fake.client);
    expect(report).toMatchObject({ reconciled: 1, reconcileErrors: 0 });
    expect((await orgRow(org.id)).plan).toBe("kette");
    expect(fake.callsTo("subscriptions.retrieve").map((c) => c.args[0])).toEqual([org.stripeSubscriptionId]);
    expect((await orgRow(ended.id)).billingStatus).toBe("cancelled");

    // Without a client (no key) the reconcile is skipped.
    expect((await billing.cron.runBillingNightly(new Date(), null)).reconciled).toBeNull();
  });
});
