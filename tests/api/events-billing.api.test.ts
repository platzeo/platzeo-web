/**
 * The audit log for what Stripe and the billing cron do to a subscription.
 *
 * Like the other billing tests this calls the app's webhook handler and cron
 * inside the test process (the test server has no webhook secret, and the
 * cron needs a clock the test can move). Events are signed fixtures; nothing
 * talks to Stripe. Who sees the entries is then asked over HTTP.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { event, stripeId, subscription } from "../fixtures/stripe/events";
import { login } from "../helpers/auth";
import { billing, createMember, createOrgRestaurant, createTrialOrg, deliver, orgRow } from "../helpers/billing";
import { resetDb } from "../helpers/db";
import { auditMark, auditSince, secretsIn } from "../helpers/events";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const DAY = 86_400_000;

beforeAll(async () => {
  await resetDb();
}, 60_000);

describe("a signed Stripe event", () => {
  it("records the state change once, by Stripe, for the organisation", async () => {
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY));
    const home = await createOrgRestaurant(org.id);
    const second = await createOrgRestaurant(org.id);
    const owner = await createMember(home.restaurant.id);
    const otherOwner = await createMember(second.restaurant.id);
    const subId = stripeId("sub");
    const created = event("customer.subscription.created", subscription({ id: subId, orgId: org.id, plan: "pro" }));

    const mark = await auditMark();
    expect((await deliver(created)).status).toBe(200);
    expect(await orgRow(org.id)).toMatchObject({ plan: "pro", billingStatus: "active" });

    const entries = (await auditSince(mark)).filter((e) => e.organisationId === org.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "billing.state.changed",
      area: "billing",
      actorKind: "system",
      actorId: "stripe",
      actorName: "Stripe",
      actorUserId: null,
      restaurantId: null,
      organisationId: org.id,
      entityType: "organisation",
      entityId: org.id,
    });
    expect((entries[0].changes ?? []).map((c) => c.field)).toEqual(expect.arrayContaining(["billingStatus", "plan"]));
    // No Stripe ids, no payload.
    expect(secretsIn(entries, [subId, created.id, "cus_fixture", "price_"])).toEqual([]);

    // Stripe delivers the same event again: nothing new.
    expect((await deliver(created)).status).toBe(200);
    // And an update that changes no state field records nothing either.
    await deliver(event("customer.subscription.updated", subscription({ id: subId, orgId: org.id, plan: "pro" })));
    expect((await auditSince(mark)).filter((e) => e.organisationId === org.id)).toHaveLength(1);

    // Every restaurant of the organisation shows it; nobody else does.
    for (const person of [owner, otherOwner]) {
      const jar = await login(person.email, person.password);
      const res = await request("/api/admin/audit?area=billing", { jar });
      expect(res.status).toBe(200);
      expect(res.json<{ entries: { id: number }[] }>().entries.map((e) => e.id)).toContain(entries[0].id);
    }
    const stranger = await createOwnedRestaurant();
    const strangerJar = await login(stranger.owner.email, stranger.owner.password);
    const foreign = await request("/api/admin/audit?area=billing", { jar: strangerJar });
    expect(foreign.json<{ entries: unknown[] }>().entries).toEqual([]);
  });

  it("records a cancellation to the period end with the date", async () => {
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY));
    const subId = stripeId("sub");
    await deliver(event("customer.subscription.created", subscription({ id: subId, orgId: org.id, plan: "starter" })));
    const mark = await auditMark();
    await deliver(
      event("customer.subscription.updated", subscription({ id: subId, orgId: org.id, plan: "starter", cancelAtPeriodEnd: true })),
    );
    const entries = (await auditSince(mark)).filter((e) => e.organisationId === org.id);
    expect(entries).toHaveLength(1);
    expect(entries[0].actorId).toBe("stripe");
    expect((entries[0].changes ?? []).map((c) => c.field)).toContain("cancelAtPeriodEnd");
    expect(entries[0].summary).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });
});

describe("the billing cron", () => {
  it("records a trial that ran out, once, as the cron", async () => {
    const org = await createTrialOrg(new Date(Date.now() - DAY));
    const mark = await auditMark();
    await billing.cron.runBillingCron(new Date());
    await billing.cron.runBillingCron(new Date());
    expect((await orgRow(org.id)).billingStatus).toBe("paused");

    const entries = (await auditSince(mark)).filter((e) => e.organisationId === org.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "billing.state.changed",
      actorKind: "system",
      actorId: "cron",
      restaurantId: null,
    });
    expect(entries[0].summary).toContain("Testphase");
  });
});
