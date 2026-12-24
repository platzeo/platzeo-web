/**
 * The Stripe webhook, one signed fixture per path.
 *
 * Every event is built in tests/fixtures/stripe/events.ts, signed with a test
 * webhook secret through the Stripe SDK's own helper and posted to the route
 * handler. Nothing talks to Stripe.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  charge,
  checkoutSession,
  dispute,
  event,
  invoice,
  signedRequest,
  stripeId,
  subscription,
  unix,
} from "../fixtures/stripe/events";
import {
  ALERT_EMAIL,
  billing,
  createOrg,
  createOrgRestaurant,
  createTrialOrg,
  deliver,
  eventRow,
  grantCredits,
  ledgerOf,
  orgRow,
  post,
  mailText,
} from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { clearInbox, mailsTo, waitForMail } from "../helpers/mailpit";

const DAY = 86_400;
const inDays = (n: number) => new Date(Date.now() + n * DAY * 1000);

/** Subjects of the mails an address received, oldest first. */
async function subjects(to: string): Promise<string[]> {
  return (await mailsTo(to)).map((m) => m.subject).reverse();
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

describe("signature and secret", () => {
  const evt = () => event("customer.subscription.updated", subscription({ plan: "pro" }));

  it("rejects a request without a signature header", async () => {
    const res = await post(JSON.stringify(evt()));
    expect(res.status).toBe(400);
  });

  it("rejects a signature made with another secret", async () => {
    const e = evt();
    const res = await deliver(e, "whsec_some_other_secret_0123456789");
    expect(res.status).toBe(400);
    expect(await eventRow(e.id)).toBeNull();
  });

  it("rejects a body that was changed after signing", async () => {
    const e = evt();
    const { rawBody, signature } = signedRequest(e);
    const res = await post(rawBody.replace("plan_pro_monthly", "plan_kette_monthly"), {
      "stripe-signature": signature,
    });
    expect(res.status).toBe(400);
    expect(await eventRow(e.id)).toBeNull();
  });

  // The SDK accepts a signature made with an empty key when the secret is an
  // empty string. A forged event could then switch any organisation to Max.
  it("refuses to process anything while the webhook secret is empty", async () => {
    const org = await createTrialOrg(inDays(5));
    const forged = event(
      "customer.subscription.created",
      subscription({ plan: "kette", orgId: org.id, customer: "cus_forged" }),
    );
    for (const secret of ["", "   ", "not-a-webhook-secret"]) {
      const { rawBody, signature } = signedRequest(forged, secret || "x");
      // Signed with the empty key, exactly as an attacker would.
      const emptyKeySignature = signedRequest(forged, "").signature;
      for (const sig of [signature, emptyKeySignature]) {
        const res = await billing.webhook.handleStripeWebhook({ rawBody, signature: sig, secret });
        expect(res.status, `secret ${JSON.stringify(secret)}`).toBe(503);
      }
    }
    // And through the route, with the variable itself empty.
    const previous = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = "";
    try {
      const { rawBody, signature } = signedRequest(forged, "");
      expect((await post(rawBody, { "stripe-signature": signature })).status).toBe(503);
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = previous;
    }
    expect(await eventRow(forged.id)).toBeNull();
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "trialing", plan: "starter" });
  });
});

describe("first subscription", () => {
  it("activates the organisation from checkout.session.completed and customer.subscription.created", async () => {
    const org = await createTrialOrg(inDays(5));
    const subId = stripeId("sub");
    const customer = stripeId("cus");
    const periodEnd = unix() + 30 * DAY;

    const session = await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", orgId: org.id, customer, subscription: subId, metadata: { plan: "pro" } }),
      ),
    );
    expect(session).toEqual({ status: 200, body: { received: true } });
    // The session links customer and subscription; it does not activate.
    expect(await orgRow(org.id)).toMatchObject({
      stripeCustomerId: customer,
      stripeSubscriptionId: subId,
      billingStatus: "trialing",
    });

    const created = await deliver(
      event(
        "customer.subscription.created",
        subscription({ id: subId, customer, orgId: org.id, plan: "pro", loyalty: true, periodEnd }),
      ),
    );
    expect(created.status).toBe(200);
    const after = await orgRow(org.id);
    expect(after).toMatchObject({
      billingStatus: "active",
      plan: "pro",
      stripeCustomerId: customer,
      stripeSubscriptionId: subId,
      stripeSubscriptionStatus: "active",
      addonLoyalty: true,
      cancelAtPeriodEnd: false,
    });
    expect(after.currentPeriodEnd?.getTime()).toBe(periodEnd * 1000);

    const mail = await waitForMail({ to: org.billingEmail, subject: "Ihr Abonnement ist aktiv" });
    expect(mailText(mail)).toContain("Pro");
    expect(mailText(mail)).toContain("Treueprogramm");
  });

  it("ends in the same state when the two events arrive the other way round", async () => {
    const org = await createTrialOrg(inDays(5));
    const subId = stripeId("sub");
    const customer = stripeId("cus");

    await deliver(
      event("customer.subscription.created", subscription({ id: subId, customer, orgId: org.id, plan: "pro" })),
    );
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", orgId: org.id, customer, subscription: subId }),
      ),
    );
    expect(await orgRow(org.id)).toMatchObject({
      billingStatus: "active",
      plan: "pro",
      stripeCustomerId: customer,
      stripeSubscriptionId: subId,
      stripeSubscriptionStatus: "active",
    });
    expect((await subjects(org.billingEmail)).filter((s) => s.includes("Abonnement ist aktiv"))).toHaveLength(1);
  });

  it("takes the plan from the purchased price, not from session metadata", async () => {
    const org = await createTrialOrg(inDays(5));
    const subId = stripeId("sub");
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", orgId: org.id, subscription: subId, metadata: { plan: "kette" } }),
      ),
    );
    expect((await orgRow(org.id)).plan).toBe("starter");
    await deliver(event("customer.subscription.created", subscription({ id: subId, orgId: org.id, plan: "starter" })));
    expect(await orgRow(org.id)).toMatchObject({ plan: "starter", billingStatus: "active" });
  });

  it("does not activate anything for an unpaid session or an incomplete subscription", async () => {
    const org = await createTrialOrg(inDays(5));
    const subId = stripeId("sub");
    const unpaid = await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", orgId: org.id, subscription: subId, paymentStatus: "unpaid" }),
      ),
    );
    expect(unpaid.body).toMatchObject({ ignored: true });
    await deliver(
      event(
        "customer.subscription.created",
        subscription({ id: subId, orgId: org.id, plan: "pro", status: "incomplete" }),
      ),
    );
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "trialing", plan: "starter", stripeSubscriptionId: null });

    // The payment goes through later.
    await deliver(
      event("customer.subscription.updated", subscription({ id: subId, orgId: org.id, plan: "pro", status: "active" })),
    );
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", plan: "pro", stripeSubscriptionId: subId });
  });

  it("finds the organisation of a session created before organisations were billed", async () => {
    const org = await createTrialOrg(inDays(5));
    const { restaurant } = await createOrgRestaurant(org.id);
    const subId = stripeId("sub");
    const res = await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", subscription: subId, metadata: { restaurantId: restaurant.id, plan: "pro" } }),
      ),
    );
    expect(res.status).toBe(200);
    expect((await orgRow(org.id)).stripeSubscriptionId).toBe(subId);
  });
});

describe("duplicate and out-of-order delivery", () => {
  it("processes an event once, however often it is delivered", async () => {
    const org = await createTrialOrg(inDays(5));
    const sub = { id: stripeId("sub"), customer: stripeId("cus"), orgId: org.id, plan: "starter" as const };
    const evt = event("customer.subscription.created", subscription(sub));
    expect((await deliver(evt)).body).toEqual({ received: true });
    const second = await deliver(evt);
    expect(second).toEqual({ status: 200, body: { received: true, duplicate: true } });

    // Two at the same time serialise on the event row.
    const other = event("customer.subscription.updated", subscription(sub), { created: unix() + 5 });
    const [a, b] = await Promise.all([deliver(other), deliver(other)]);
    expect([a.body.duplicate === true, b.body.duplicate === true].filter(Boolean)).toHaveLength(1);

    expect(await eventRow(evt.id)).toMatchObject({ status: "processed", attempts: 2 });
    expect((await subjects(org.billingEmail)).filter((s) => s.includes("Abonnement ist aktiv"))).toHaveLength(1);
  });

  it("ignores an older update that arrives after a newer one", async () => {
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id };
    const t = unix();

    await deliver(event("customer.subscription.updated", subscription({ ...sub, plan: "pro" }), { created: t }));
    expect((await orgRow(org.id)).plan).toBe("pro");

    // Created a minute earlier, delivered later (a retry).
    const late = event("customer.subscription.updated", subscription({ ...sub, plan: "starter" }), {
      created: t - 60,
    });
    const res = await deliver(late);
    expect(res.body).toMatchObject({ ignored: true });
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", pendingPlan: null });
    expect(await eventRow(late.id)).toMatchObject({ status: "ignored", error: "subscription event stale" });
  });

  it("does not let a late event revive a cancelled subscription", async () => {
    const org = await createOrg({ plan: "pro" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "pro" as const };
    const t = unix();

    await deliver(
      event("customer.subscription.deleted", subscription({ ...sub, status: "canceled" }), { created: t }),
    );
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "cancelled", stripeSubscriptionStatus: "canceled" });

    // An `updated` with status active: older, and once more with a newer
    // timestamp. An ended subscription never changes state again.
    for (const created of [t - 3600, t + 3600]) {
      const res = await deliver(
        event("customer.subscription.updated", subscription({ ...sub, status: "active" }), { created }),
      );
      expect(res.body).toMatchObject({ ignored: true });
    }
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "cancelled", stripeSubscriptionStatus: "canceled" });
  });

  it("orders created before updated when both carry the same second", async () => {
    const org = await createTrialOrg(inDays(5));
    const subId = stripeId("sub");
    const t = unix();
    await deliver(
      event("customer.subscription.updated", subscription({ id: subId, orgId: org.id, plan: "pro", status: "active" }), { created: t }),
    );
    await deliver(
      event("customer.subscription.created", subscription({ id: subId, orgId: org.id, plan: "pro", status: "incomplete" }), { created: t }),
    );
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", stripeSubscriptionStatus: "active" });
  });
});

describe("one subscription per organisation", () => {
  it("leaves the organisation alone when a second subscription appears, and alerts the platform", async () => {
    const org = await createOrg({ plan: "starter" });
    const secondId = stripeId("sub");
    const second = subscription({ id: secondId, customer: org.stripeCustomerId!, orgId: org.id, plan: "kette" });

    const created = await deliver(event("customer.subscription.created", second));
    expect(created.body).toMatchObject({ ignored: true });
    expect(await orgRow(org.id)).toMatchObject({
      plan: "starter",
      billingStatus: "active",
      stripeSubscriptionId: org.stripeSubscriptionId,
    });
    const alert = await waitForMail({ to: ALERT_EMAIL, subject: "zweites Stripe-Abonnement" });
    expect(mailText(alert)).toContain(secondId);

    // Ending the duplicate must not touch the paid subscription. This used
    // to suspend the restaurant.
    const deleted = await deliver(
      event("customer.subscription.deleted", { ...second, status: "canceled" }, { created: unix() + 5 }),
    );
    expect(deleted.body).toMatchObject({ ignored: true });
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", stripeSubscriptionId: org.stripeSubscriptionId });
    expect((await mailsTo(ALERT_EMAIL)).filter((m) => mailText(m).includes(secondId))).toHaveLength(1);
    expect((await subjects(org.billingEmail)).some((s) => s.includes("beendet"))).toBe(false);
  });

  it("adopts a new subscription once the old one has ended (reactivation), credits intact", async () => {
    const org = await createOrg({ plan: "pro" });
    await grantCredits(org.id, 50);
    const old = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id };
    await deliver(event("customer.subscription.deleted", subscription({ ...old, plan: "pro", status: "canceled" })));
    expect((await orgRow(org.id)).billingStatus).toBe("cancelled");

    const newId = stripeId("sub");
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "subscription", orgId: org.id, customer: old.customer, subscription: newId }),
        { created: unix() + 10 },
      ),
    );
    await deliver(
      event(
        "customer.subscription.created",
        subscription({ id: newId, customer: old.customer, orgId: org.id, plan: "starter" }),
        { created: unix() + 10 },
      ),
    );
    expect(await orgRow(org.id)).toMatchObject({
      billingStatus: "active",
      plan: "starter",
      stripeSubscriptionId: newId,
      pausedAt: null,
      pausedReason: null,
      packCredits: 50,
    });
  });
});

describe("plan changes", () => {
  it("applies an upgrade at once", async () => {
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id };
    await deliver(event("customer.subscription.updated", subscription({ ...sub, plan: "pro" })));
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", pendingPlan: null, billingStatus: "active" });
    // The proration invoice that comes with it changes nothing.
    const paid = await deliver(
      event("invoice.paid", invoice({ subscription: sub.id, status: "paid", billingReason: "subscription_update" })),
    );
    expect(paid.status).toBe(200);
    const mail = await waitForMail({ to: org.billingEmail, subject: "Ihr Tarif wurde geändert: Pro" });
    expect(mailText(mail)).toContain("Starter");
    // 200 reservations apply to the running month straight away.
    const state = billing.state.resolveBillingState(await orgRow(org.id));
    expect(state.plan.reservationQuota).toBe(200);
  });

  it("keeps the plan until the period ends on a downgrade, then the cron applies it and pauses surplus restaurants", async () => {
    const org = await createOrg({ plan: "pro" });
    const first = await createOrgRestaurant(org.id, { name: "Stammhaus" });
    const second = await createOrgRestaurant(org.id, { name: "Zweigstelle" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id };
    const periodEnd = unix() + 10 * DAY;

    await deliver(event("customer.subscription.updated", subscription({ ...sub, plan: "starter", periodEnd })));
    const pending = await orgRow(org.id);
    expect(pending).toMatchObject({ plan: "pro", pendingPlan: "starter" });
    expect(pending.pendingPlanFrom?.getTime()).toBe(periodEnd * 1000);
    const scheduled = await waitForMail({ to: org.billingEmail, subject: "Tarifwechsel zum" });
    expect(mailText(scheduled)).toContain("2 Restaurants");

    // A further event with the same price does not send the mail again.
    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, plan: "starter", periodEnd }), { created: unix() + 5 }),
    );
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Tarifwechsel zum"))).toHaveLength(1);

    // Before the date nothing happens.
    expect((await billing.cron.runBillingCron(new Date((periodEnd - 60) * 1000))).downgradesApplied).toBe(0);
    // The owner keeps the newer restaurant online.
    await billing.checkout.setDowngradeKeepChoice(org.id, [second.restaurant.id]);

    const report = await billing.cron.runBillingCron(new Date((periodEnd + 60) * 1000));
    expect(report.downgradesApplied).toBe(1);
    expect(await orgRow(org.id)).toMatchObject({ plan: "starter", pendingPlan: null, pendingPlanFrom: null });
    const rows = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
    const over = Object.fromEntries(rows.map((r) => [r.id, r.overPlanLimit]));
    expect(over[first.restaurant.id]).toBe(true);
    expect(over[second.restaurant.id]).toBe(false);
    const applied = await waitForMail({ to: org.billingEmail, subject: "Ihr Tarif wurde geändert: Starter" });
    expect(mailText(applied)).toContain("Stammhaus");

    // An upgrade brings the restaurant back.
    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, plan: "pro" }), { created: periodEnd + 120 }),
    );
    const back = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
    expect(back.every((r) => !r.overPlanLimit)).toBe(true);
  });

  it("applies a due downgrade when the renewal event arrives before the cron", async () => {
    const periodEnd = unix() - 60;
    const org = await createOrg({
      plan: "pro",
      pendingPlan: "starter",
      pendingPlanFrom: new Date(periodEnd * 1000),
    });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id };
    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, plan: "starter", periodEnd: unix() + 30 * DAY })),
    );
    // Not postponed by another month.
    expect(await orgRow(org.id)).toMatchObject({ plan: "starter", pendingPlan: null, pendingPlanFrom: null });
  });
});

describe("loyalty add-on", () => {
  it("follows the subscription items, in either order, without touching the plan", async () => {
    const org = await createOrg({ plan: "pro" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "pro" as const };
    const t = unix();
    const periodEnd = t + 20 * DAY;

    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, loyalty: true, loyaltyFirst: true, periodEnd }), { created: t }),
    );
    expect(await orgRow(org.id)).toMatchObject({ addonLoyalty: true, addonLoyaltyEndedAt: null, plan: "pro" });
    await waitForMail({ to: org.billingEmail, subject: "Treueprogramm aktiviert" });

    // Removed: it runs to the end of the paid period.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, periodEnd }), { created: t + 10 }));
    const ending = await orgRow(org.id);
    expect(ending).toMatchObject({ addonLoyalty: true, plan: "pro" });
    expect(ending.addonLoyaltyEndedAt?.getTime()).toBe(periodEnd * 1000);
    await waitForMail({ to: org.billingEmail, subject: "Treueprogramm endet am" });
    const before = billing.state.resolveBillingState(ending, new Date((periodEnd - 1) * 1000));
    expect(billing.gate.hasAddon(before, "loyalty")).toBe(true);
    const after = billing.state.resolveBillingState(ending, new Date(periodEnd * 1000));
    expect(billing.gate.hasAddon(after, "loyalty")).toBe(false);
    expect(billing.gate.loyaltyAccess(after, new Date(periodEnd * 1000))).toBe("redeem_only");

    // Booked again: everything is back.
    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, loyalty: true, periodEnd }), { created: t + 20 }),
    );
    expect(await orgRow(org.id)).toMatchObject({ addonLoyalty: true, addonLoyaltyEndedAt: null });
  });
});

describe("failed payments (14 days of service, then paused)", () => {
  it("goes past due with one mail and back to active when the invoice is paid", async () => {
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "starter" as const };
    const t = unix();
    const inv = invoice({ subscription: sub.id, customer: sub.customer });

    await deliver(event("invoice.payment_failed", inv, { created: t }));
    const pastDue = await orgRow(org.id);
    expect(pastDue.billingStatus).toBe("past_due");
    expect(pastDue.pastDueSince?.getTime()).toBe(t * 1000);
    const failed = await waitForMail({ to: org.billingEmail, subject: "Zahlung fehlgeschlagen" });
    expect(mailText(failed)).toContain(billing.time.formatBerlinDate(new Date((t + 14 * DAY) * 1000)));

    // Stripe's status follows; `unpaid` is treated like `past_due`. The 14
    // days keep counting from the first failure.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: t + 5 }));
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "unpaid" }), { created: t + 3 * DAY }));
    await deliver(event("invoice.payment_failed", inv, { created: t + 3 * DAY }));
    const still = await orgRow(org.id);
    expect(still).toMatchObject({ billingStatus: "past_due", stripeSubscriptionStatus: "unpaid" });
    expect(still.pastDueSince?.getTime()).toBe(t * 1000);
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Zahlung fehlgeschlagen"))).toHaveLength(1);
    // Full service meanwhile.
    expect(billing.state.resolveBillingState(still, new Date((t + 13 * DAY) * 1000)).serviceActive).toBe(true);

    await deliver(event("invoice.paid", { ...inv, status: "paid" }, { created: t + 4 * DAY }));
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "active" }), { created: t + 4 * DAY + 5 }));
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pastDueSince: null, pausedAt: null });
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Zahlung eingegangen"))).toHaveLength(1);

    // A failure event for the invoice that is already paid arrives late.
    const lateFailure = await deliver(event("invoice.payment_failed", inv, { created: t + 2 * DAY }));
    expect(lateFailure.body).toMatchObject({ ignored: true });
    expect((await orgRow(org.id)).billingStatus).toBe("active");
  });

  it("stays past due when the renewal's older \"active\" event arrives after the failed payment", async () => {
    // Found in the Stripe test pass: Stripe sends `updated` (active, new
    // period), then `updated` (past_due) and `invoice.payment_failed`. With
    // the first one delivered late the organisation went back to active and
    // got "Zahlung eingegangen" although nothing was paid.
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "starter" as const };
    const t = unix();
    const inv = invoice({ subscription: sub.id, customer: sub.customer });

    await deliver(event("invoice.payment_failed", inv, { created: t }));
    const renewed = await deliver(
      event("customer.subscription.updated", subscription({ ...sub, status: "active", periodEnd: t + 30 * DAY }), { created: t - 6 }),
    );
    expect(renewed.status).toBe(200);
    const row = await orgRow(org.id);
    expect(row.billingStatus).toBe("past_due");
    expect(row.pastDueSince?.getTime()).toBe(t * 1000);
    // The rest of the snapshot is applied.
    expect(row.currentPeriodEnd?.getTime()).toBe((t + 30 * DAY) * 1000);

    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: t - 1 }));
    expect((await orgRow(org.id)).pastDueSince?.getTime()).toBe(t * 1000);
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Zahlung eingegangen"))).toEqual([]);

    // An "active" event from after the failure does recover it.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "active" }), { created: t + 60 }));
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pastDueSince: null });
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Zahlung eingegangen"))).toHaveLength(1);
  });

  it("stays active when an older \"past due\" event arrives after the paid invoice (S2SP-003)", async () => {
    // The mirror case: `invoice.paid` delivered first, then the older
    // `updated` (past_due), then `updated` (active). The organisation went
    // past due again in between and could get a second "Zahlung eingegangen".
    const t = unix();
    const org = await createOrg({ plan: "starter", billingStatus: "past_due", pastDueSince: new Date((t - 3 * DAY) * 1000), stripeSubscriptionStatus: "past_due" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "starter" as const };
    const inv = invoice({ subscription: sub.id, customer: sub.customer });

    await deliver(event("invoice.paid", { ...inv, status: "paid" }, { created: t }));
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pastDueSince: null });

    const older = await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: t - 4 }));
    expect(older.status).toBe(200);
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pastDueSince: null, stripeSubscriptionStatus: "active" });

    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "active" }), { created: t + 1 }));
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pastDueSince: null });
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Zahlung eingegangen"))).toHaveLength(1);

    // A failure after the payment counts again.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: t + 30 * DAY }));
    const again = await orgRow(org.id);
    expect(again.billingStatus).toBe("past_due");
    expect(again.pastDueSince?.getTime()).toBe((t + 30 * DAY) * 1000);
  });

  it("pauses on day 14 and cancels when Stripe gives up", async () => {
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "starter" as const };
    const t = unix() - 20 * DAY;

    await deliver(event("invoice.payment_failed", invoice({ subscription: sub.id }), { created: t }));
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: t + 5 }));
    const row = await orgRow(org.id);
    // Day 14 has passed: paused by the clock, before any cron ran.
    const day14 = new Date((t + 14 * DAY) * 1000);
    expect(billing.state.resolveBillingState(row, new Date(day14.getTime() - 1000))).toMatchObject({ status: "past_due" });
    expect(billing.state.resolveBillingState(row, day14)).toMatchObject({ status: "paused", pausedReason: "payment_failed" });

    const report = await billing.cron.runBillingCron(new Date());
    expect(report.pausedForPayment).toBe(1);
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "paused", pausedReason: "payment_failed" });
    await waitForMail({ to: org.billingEmail, subject: "Online-Reservierung pausiert – Zahlung offen" });

    // A further past_due event does not put it back into service.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, status: "past_due" }), { created: unix() - 100 }));
    expect((await orgRow(org.id)).billingStatus).toBe("paused");

    await deliver(event("customer.subscription.deleted", subscription({ ...sub, status: "canceled" }), { created: unix() }));
    const ended = await orgRow(org.id);
    expect(ended).toMatchObject({ billingStatus: "cancelled", pausedReason: "subscription_ended" });
    // The staff grace keeps counting from the pause, not from the cancellation.
    expect(ended.pausedAt?.getTime()).toBe(day14.getTime());
  });

  it("recovers a paused organisation when the open invoice is paid after all", async () => {
    const since = new Date(Date.now() - 16 * DAY * 1000);
    const org = await createOrg({
      billingStatus: "paused",
      pausedReason: "payment_failed",
      pausedAt: new Date(since.getTime() + 14 * DAY * 1000),
      pastDueSince: since,
      stripeCustomerId: stripeId("cus"),
      stripeSubscriptionId: stripeId("sub"),
      stripeSubscriptionStatus: "past_due",
    });
    await deliver(event("invoice.paid", invoice({ subscription: org.stripeSubscriptionId!, status: "paid" })));
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", pausedAt: null, pausedReason: null, pastDueSince: null });
    await waitForMail({ to: org.billingEmail, subject: "Zahlung eingegangen" });
  });

  it("asks the owner to confirm a payment that needs authentication", async () => {
    const org = await createOrg();
    const inv = invoice({ subscription: org.stripeSubscriptionId!, hostedInvoiceUrl: "https://invoice.stripe.com/i/confirm_me" });
    await deliver(event("invoice.payment_action_required", inv));
    await deliver(event("invoice.payment_action_required", inv, { created: unix() + 5 }));
    const mail = await waitForMail({ to: org.billingEmail, subject: "Bitte bestätigen Sie Ihre Zahlung" });
    expect(mail.links).toContain("https://invoice.stripe.com/i/confirm_me");
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Bitte bestätigen"))).toHaveLength(1);
    expect((await orgRow(org.id)).billingStatus).toBe("active");
  });

  it("ignores a failed first payment at checkout", async () => {
    const org = await createOrg();
    const res = await deliver(
      event("invoice.payment_failed", invoice({ subscription: org.stripeSubscriptionId!, billingReason: "subscription_create" })),
    );
    expect(res.body).toMatchObject({ ignored: true });
    expect((await orgRow(org.id)).billingStatus).toBe("active");
  });
});

describe("cancellation", () => {
  it("confirms the end date, keeps full service, then ends in cancelled", async () => {
    const org = await createOrg({ plan: "pro", addonLoyalty: true });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "pro" as const, loyalty: true };
    const t = unix();
    const periodEnd = t + 12 * DAY;

    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, cancelAtPeriodEnd: true, periodEnd }), { created: t }),
    );
    const cancelling = await orgRow(org.id);
    expect(cancelling).toMatchObject({ billingStatus: "active", cancelAtPeriodEnd: true });
    expect(cancelling.currentPeriodEnd?.getTime()).toBe(periodEnd * 1000);
    const mail = await waitForMail({ to: org.billingEmail, subject: "Kündigung bestätigt" });
    expect(mail.subject).toContain(billing.time.formatBerlinDate(new Date(periodEnd * 1000)));

    // Taking it back clears the flag, without a second confirmation mail later.
    await deliver(event("customer.subscription.updated", subscription({ ...sub, periodEnd }), { created: t + 10 }));
    expect((await orgRow(org.id)).cancelAtPeriodEnd).toBe(false);
    await deliver(
      event("customer.subscription.updated", subscription({ ...sub, cancelAtPeriodEnd: true, periodEnd }), { created: t + 20 }),
    );

    await deliver(
      event("customer.subscription.deleted", subscription({ ...sub, status: "canceled", periodEnd }), { created: periodEnd }),
    );
    const ended = await orgRow(org.id);
    expect(ended).toMatchObject({
      billingStatus: "cancelled",
      pausedReason: "subscription_ended",
      cancelAtPeriodEnd: false,
      addonLoyalty: false,
      // Kept so late events for it are recognised; no longer live.
      stripeSubscriptionId: sub.id,
      stripeSubscriptionStatus: "canceled",
      stripeCustomerId: sub.customer,
    });
    expect(ended.pausedAt?.getTime()).toBe(periodEnd * 1000);
    expect(ended.addonLoyaltyEndedAt?.getTime()).toBe(periodEnd * 1000);
    const state = billing.state.resolveBillingState(ended);
    expect(state).toMatchObject({ hasLiveSubscription: false, serviceActive: false });
    await waitForMail({ to: org.billingEmail, subject: "Ihr Abonnement ist beendet" });
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Kündigung bestätigt"))).toHaveLength(1);
  });
});

describe("reservation packs", () => {
  it("credits a paid pack purchase once", async () => {
    const org = await createOrg();
    const pi = stripeId("pi");
    const session = checkoutSession({
      mode: "payment",
      orgId: org.id,
      paymentIntent: pi,
      metadata: { kind: "pack", quantity: "2" },
      amountSubtotal: 2000,
    });
    await deliver(event("checkout.session.completed", session));
    expect((await orgRow(org.id)).packCredits).toBe(100);
    // The same session again under a new event id (and the async variant).
    await deliver(event("checkout.session.completed", session));
    await deliver(event("checkout.session.async_payment_succeeded", session));
    expect((await orgRow(org.id)).packCredits).toBe(100);
    const ledger = await ledgerOf(org.id);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ delta: 100, reason: "purchase", balanceAfter: 100, stripeRef: session.id, stripePaymentIntent: pi });
    // A pack never changes the subscription.
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "active", stripeSubscriptionId: org.stripeSubscriptionId });
    const mail = await waitForMail({ to: org.billingEmail, subject: "100 zusätzliche Reservierungen gutgeschrieben" });
    expect(mailText(mail)).toContain("100 Reservierungen");
    expect((await subjects(org.billingEmail)).filter((s) => s.includes("gutgeschrieben"))).toHaveLength(1);
  });

  it("never credits more packs than were paid for", async () => {
    const org = await createOrg();
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "payment", orgId: org.id, metadata: { kind: "pack", quantity: "10" }, amountSubtotal: 1000 }),
      ),
    );
    expect((await orgRow(org.id)).packCredits).toBe(50);
  });

  it("waits for an asynchronous payment (SEPA) before crediting", async () => {
    const org = await createOrg();
    const session = checkoutSession({
      mode: "payment",
      orgId: org.id,
      metadata: { kind: "pack", quantity: "1" },
      amountSubtotal: 1000,
      paymentStatus: "unpaid",
    });
    const pending = await deliver(event("checkout.session.completed", session));
    expect(pending.body).toMatchObject({ ignored: true });
    expect((await orgRow(org.id)).packCredits).toBe(0);

    const failed = await deliver(event("checkout.session.async_payment_failed", session));
    expect(failed.body).toMatchObject({ ignored: true });
    expect((await orgRow(org.id)).packCredits).toBe(0);

    await deliver(event("checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" }));
    expect((await orgRow(org.id)).packCredits).toBe(50);
  });

  it("takes credits back on a refund, in proportion, and never below zero", async () => {
    const org = await createOrg();
    const pi = stripeId("pi");
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "payment", orgId: org.id, paymentIntent: pi, metadata: { kind: "pack", quantity: "2" }, amountSubtotal: 2000 }),
      ),
    );
    const ch = stripeId("ch");
    // Half refunded.
    const half = event("charge.refunded", charge({ id: ch, paymentIntent: pi, amount: 2000, amountRefunded: 1000 }));
    await deliver(half);
    await deliver(half);
    await deliver(event("charge.refunded", charge({ id: ch, paymentIntent: pi, amount: 2000, amountRefunded: 1000 })));
    expect((await orgRow(org.id)).packCredits).toBe(50);

    // 30 credits get used, then the rest is refunded: 20 are left to take.
    await db.update(schema.organisations).set({ packCredits: 20 }).where(eq(schema.organisations.id, org.id));
    await deliver(event("charge.refunded", charge({ id: ch, paymentIntent: pi, amount: 2000, amountRefunded: 2000 })));
    expect((await orgRow(org.id)).packCredits).toBe(0);
    const refunds = (await ledgerOf(org.id)).filter((l) => l.reason === "refund");
    expect(refunds.map((l) => l.delta)).toEqual([-50, -20]);
    expect(refunds.at(-1)?.balanceAfter).toBe(0);
  });

  it("removes the credits of a disputed pack payment and alerts the platform", async () => {
    const org = await createOrg();
    const pi = stripeId("pi");
    await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "payment", orgId: org.id, paymentIntent: pi, metadata: { kind: "pack", quantity: "1" }, amountSubtotal: 1000 }),
      ),
    );
    const d = dispute({ paymentIntent: pi, amount: 1000 });
    await deliver(event("charge.dispute.created", d));
    await deliver(event("charge.dispute.created", d));
    expect((await orgRow(org.id)).packCredits).toBe(0);
    expect((await ledgerOf(org.id)).filter((l) => l.reason === "dispute")).toHaveLength(1);
    const alert = await waitForMail({ to: ALERT_EMAIL, subject: "Zahlung angefochten" });
    expect(mailText(alert)).toContain(d.id);
  });

  it("ignores refunds and disputes of payments that bought no pack", async () => {
    const org = await createOrg();
    await grantCredits(org.id, 50);
    const refund = await deliver(
      event("charge.refunded", charge({ paymentIntent: stripeId("pi"), amount: 800, amountRefunded: 800 })),
    );
    expect(refund.body).toMatchObject({ ignored: true });
    const d = dispute({ paymentIntent: stripeId("pi"), amount: 800 });
    expect((await deliver(event("charge.dispute.created", d))).status).toBe(200);
    expect((await orgRow(org.id)).packCredits).toBe(50);
    // A disputed subscription payment still reaches a human.
    const alerts = (await mailsTo(ALERT_EMAIL)).filter((m) => mailText(m).includes(d.id));
    expect(alerts).toHaveLength(1);
  });

  it("does not activate or credit anything for a one-time payment with restaurant metadata", async () => {
    const org = await createTrialOrg(inDays(5));
    const { restaurant } = await createOrgRestaurant(org.id);
    const res = await deliver(
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "payment", metadata: { restaurantId: restaurant.id, plan: "kette" }, amountSubtotal: 5800 }),
      ),
    );
    expect(res.body).toMatchObject({ ignored: true });
    expect(await orgRow(org.id)).toMatchObject({ billingStatus: "trialing", plan: "starter", packCredits: 0 });
  });
});

describe("events the handler cannot apply", () => {
  it("answers 200 to an event type it does not handle and records it as ignored", async () => {
    const evt = event("payment_method.attached", { id: stripeId("pm"), object: "payment_method" });
    expect(await deliver(evt)).toEqual({ status: 200, body: { received: true, ignored: true } });
    expect(await eventRow(evt.id)).toMatchObject({ status: "ignored", type: "payment_method.attached" });
  });

  it("records an event for an unknown organisation as failed, answers 200 and alerts the platform", async () => {
    const evt = event(
      "customer.subscription.created",
      subscription({ orgId: "11111111-2222-4333-8444-555555555555", customer: stripeId("cus"), plan: "pro" }),
    );
    expect(await deliver(evt)).toEqual({ status: 200, body: { received: true, failed: true } });
    const row = await eventRow(evt.id);
    expect(row).toMatchObject({ status: "failed", attempts: 1 });
    expect(row?.error).toContain("no organisation for subscription");
    expect(row?.payload).toMatchObject({ id: evt.id, type: "customer.subscription.created" });
    const alert = await waitForMail({ to: ALERT_EMAIL, subject: "Stripe-Webhook konnte nicht verarbeitet werden" });
    expect(mailText(alert)).toContain(evt.id);
  });

  it("records a session with a non-UUID organisation as failed instead of answering 500", async () => {
    const evt = event(
      "checkout.session.completed",
      checkoutSession({ mode: "subscription", metadata: { orgId: "'; drop table organisations; --" } }),
    );
    expect((await deliver(evt)).status).toBe(200);
    expect(await eventRow(evt.id)).toMatchObject({ status: "failed" });
  });

  it("ignores the subscription of another product in the same Stripe account, without an alert", async () => {
    // The account is shared (Stripe test pass): such an event is not a
    // failure of ours and must not raise an alert for every delivery.
    await clearInbox(ALERT_EMAIL);
    const foreign = subscription({ customer: stripeId("cus"), unknownPrice: true });
    for (const type of ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]) {
      const evt = event(type, foreign);
      expect(await deliver(evt)).toEqual({ status: 200, body: { received: true, ignored: true } });
      expect(await eventRow(evt.id)).toMatchObject({ status: "ignored", payload: null });
    }
    expect(await mailsTo(ALERT_EMAIL)).toEqual([]);

    // Started by our checkout (it names an organisation): still a failure worth a look.
    const ours = event(
      "customer.subscription.created",
      subscription({ orgId: "11111111-2222-4333-8444-555555555556", customer: stripeId("cus"), unknownPrice: true }),
    );
    expect(await deliver(ours)).toEqual({ status: 200, body: { received: true, failed: true } });
  });

  it("records a subscription with an unknown price as failed and leaves the organisation as it was", async () => {
    const org = await createOrg({ plan: "pro" });
    const evt = event(
      "customer.subscription.updated",
      subscription({ id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, unknownPrice: true }),
    );
    expect(await deliver(evt)).toEqual({ status: 200, body: { received: true, failed: true } });
    expect((await eventRow(evt.id))?.error).toContain("no item with a known plan price");
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", billingStatus: "active" });
  });

  it("can replay a failed event once its cause is fixed", async () => {
    const orgId = "99999999-2222-4333-8444-555555555555";
    const evt = event("customer.subscription.created", subscription({ orgId, customer: stripeId("cus"), plan: "pro" }));
    await deliver(evt);
    expect(await eventRow(evt.id)).toMatchObject({ status: "failed" });

    await createTrialOrg(inDays(3), { id: orgId });
    // Stripe delivering it again processes it, and so does a manual replay.
    const replay = await billing.webhook.replayStripeEvent(evt.id);
    expect(replay).toEqual({ status: 200, body: { received: true } });
    expect(await eventRow(evt.id)).toMatchObject({ status: "processed", attempts: 2, payload: null });
    expect(await orgRow(orgId)).toMatchObject({ billingStatus: "active", plan: "pro" });
    expect((await billing.webhook.replayStripeEvent(evt.id)).status).toBe(409);
  });

  it("answers 500 to an unexpected error so Stripe retries, keeps the record, and gives up after three attempts", async () => {
    const org = await createOrg();
    // An e-mail address longer than the column: the database refuses the update.
    const evt = event("customer.updated", {
      id: org.stripeCustomerId,
      object: "customer",
      email: `${"x".repeat(260)}@platzeo-test.example`,
    });
    expect((await deliver(evt)).status).toBe(500);
    expect(await eventRow(evt.id)).toMatchObject({ status: "failed", attempts: 1 });
    expect((await deliver(evt)).status).toBe(500);
    expect(await deliver(evt)).toEqual({ status: 200, body: { received: true, failed: true } });
    const row = await eventRow(evt.id);
    expect(row).toMatchObject({ status: "failed", attempts: 3 });
    expect(row?.error).toBeTruthy();
    // The failed handler left nothing behind.
    expect((await orgRow(org.id)).billingEmail).toBe(org.billingEmail);
  });
});

describe("customer events", () => {
  it("follows a changed billing address and forgets a deleted customer", async () => {
    const org = await createOrg();
    const email = `neu-${stripeId("x")}@platzeo-test.example`.toLowerCase();
    await deliver(event("customer.updated", { id: org.stripeCustomerId, object: "customer", email }));
    expect((await orgRow(org.id)).billingEmail).toBe(email);

    await deliver(event("customer.deleted", { id: org.stripeCustomerId, object: "customer", deleted: true }));
    expect((await orgRow(org.id)).stripeCustomerId).toBeNull();
  });

  it("keeps the newest billing address when an older change arrives late", async () => {
    const org = await createOrg();
    const address = (name: string) => `${name}-${stripeId("x")}@platzeo-test.example`.toLowerCase();
    const [older, newer] = [address("alt"), address("neu")];
    const changed = (email: string, created: number) =>
      event("customer.updated", { id: org.stripeCustomerId, object: "customer", email }, { created });
    await deliver(changed(newer, unix()));
    await deliver(changed(older, unix() - 60));
    expect((await orgRow(org.id)).billingEmail).toBe(newer);
  });
});
