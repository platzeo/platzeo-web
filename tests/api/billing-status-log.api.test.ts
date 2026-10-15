/**
 * BU-016: the billing status log. Every place that changes an
 * organisation's billing status or a restaurant's status writes one row,
 * with the status before and after, the moment and the cause; the platform
 * overview counts sign-ups and churn from those rows.
 *
 * Routes are called over HTTP. The Stripe webhook, the cron and the
 * nightly removal of unconfirmed sign-ups run in the test process against
 * the test database (tests/helpers/billing.ts).
 */
import { asc, eq, or } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { event, invoice, subscription, unix } from "../fixtures/stripe/events";
import { billing, createOrg, createOrgRestaurant, createTrialOrg, deliver, orgRow } from "../helpers/billing";
import { forgetLogins, login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { createPlatformAdmin, createUser } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { giveImpressum } from "../helpers/impressum";
import type { PlatformOverview } from "@/lib/platform/overview";

const { removeUnconfirmedSignups } = await import("@/lib/organisation/unconfirmed-signups");

const DAY = 86_400_000;

type Line = [subject: string, from: string | null, to: string, cause: string, reason?: string | null];

/** The log of an organisation or a restaurant, oldest first, as short tuples. */
async function logOf(id: string): Promise<Line[]> {
  const rows = await db
    .select()
    .from(schema.billingStatusLog)
    .where(or(eq(schema.billingStatusLog.restaurantId, id), eq(schema.billingStatusLog.orgId, id)))
    .orderBy(asc(schema.billingStatusLog.createdAt), asc(schema.billingStatusLog.changedAt));
  return rows
    .filter((r) => r.restaurantId === id || (r.subject === "organisation" && r.orgId === id))
    .map((r): Line => (r.reason ? [r.subject, r.fromStatus, r.toStatus, r.cause, r.reason] : [r.subject, r.fromStatus, r.toStatus, r.cause]));
}

let adminJar: CookieJar;

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  const admin = await createPlatformAdmin();
  adminJar = await login(admin.email, admin.password);
}, 120_000);

describe("every status writer adds a row", () => {
  it("signup: the organisation starts on its trial, the restaurant in setup", async () => {
    const res = await request("/api/signup", {
      json: {
        firstName: "Maria",
        lastName: "Muster",
        email: uniqueEmail("log-signup"),
        password: "Sicheres-Passwort-1",
        restaurantName: "Protokoll Stube",
        slug: uniqueSlug("log-signup"),
      },
    });
    expect(res.status, res.body).toBe(201);
    const { restaurantId } = res.json<{ restaurantId: string }>();
    const [restaurant] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, restaurantId));
    expect(await logOf(restaurant.orgId!)).toEqual([["organisation", null, "trialing", "signup"]]);
    expect(await logOf(restaurantId)).toEqual([["restaurant", null, "setup", "signup"]]);
  });

  it("going live, through the guide and through the booking-page switch", async () => {
    const org = await createOrg({ plan: "pro" });
    for (const path of ["/api/admin/setup", "/api/admin/restaurant"] as const) {
      const { restaurant } = await createOrgRestaurant(org.id, { status: "setup", bookingPageActive: false });
      await giveImpressum(restaurant.id);
      const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
      const jar = await login(owner.email, owner.password);
      const res =
        path === "/api/admin/setup"
          ? await request(path, { method: "POST", jar, json: { bookingPageActive: true } })
          : await request(path, { method: "PUT", jar, json: { bookingPageActive: true } });
      expect(res.status, res.body).toBe(200);
      expect(await logOf(restaurant.id), path).toEqual([["restaurant", "setup", "active", "customer"]]);
    }
  });

  it("an organisation owner adds a restaurant, archives and restores it", async () => {
    const org = await createOrg({ plan: "pro" });
    const orgOwner = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(orgOwner.email, orgOwner.password);
    const added = await request("/api/platform/my-organisation/restaurants", {
      method: "POST",
      jar,
      json: { name: "Zweites Haus", slug: uniqueSlug("log-added") },
    });
    expect(added.status, added.body).toBe(201);
    const id = added.json<{ id: string }>().id;
    expect((await request(`/api/platform/restaurants/${id}/archive`, { method: "POST", jar, json: { confirm: true } })).status).toBe(200);
    expect((await request(`/api/platform/restaurants/${id}/restore`, { method: "POST", jar, json: {} })).status).toBe(200);
    expect(await logOf(id)).toEqual([
      ["restaurant", null, "setup", "customer"],
      ["restaurant", "setup", "archived", "customer"],
      ["restaurant", "archived", "setup", "customer"],
    ]);
  });

  it("the platform locks and unlocks a restaurant", async () => {
    const org = await createOrg();
    const { restaurant } = await createOrgRestaurant(org.id);
    const path = `/api/platform/restaurants/${restaurant.id}/status`;
    const lock = await request(path, { method: "PATCH", jar: adminJar, json: { status: "suspended", reason: "Rechnung offen" } });
    expect(lock.status, lock.body).toBe(200);
    expect((await request(path, { method: "PATCH", jar: adminJar, json: { status: "active" } })).status).toBe(200);
    expect(await logOf(restaurant.id)).toEqual([
      ["restaurant", "active", "suspended", "platform_admin"],
      ["restaurant", "suspended", "active", "platform_admin"],
    ]);
  });

  it("the platform creates an organisation, and a restaurant with its own organisation", async () => {
    const created = await request("/api/platform/organisations", {
      method: "POST",
      jar: adminJar,
      json: { name: "Plattform GmbH", billingEmail: uniqueEmail("log-org") },
    });
    expect(created.status, created.body).toBe(201);
    expect(await logOf(created.json<{ id: string }>().id)).toEqual([["organisation", null, "trialing", "platform_admin"]]);

    const restaurant = await request("/api/platform/restaurants", {
      method: "POST",
      jar: adminJar,
      json: { name: "Plattform Haus", slug: uniqueSlug("log-platform"), ownerEmail: uniqueEmail("log-platform-owner") },
    });
    expect(restaurant.status, restaurant.body).toBe(201);
    const [row] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, restaurant.json<{ id: string }>().id));
    expect(await logOf(row.id)).toEqual([["restaurant", null, "setup", "platform_admin"]]);
    expect(await logOf(row.orgId!)).toEqual([["organisation", null, "trialing", "platform_admin"]]);
  });

  it("the platform extends a trial that ran out and ends an exemption", async () => {
    const expired = await createTrialOrg(new Date(Date.now() - DAY), {
      billingStatus: "paused",
      pausedReason: "trial_expired",
      pausedAt: new Date(Date.now() - DAY),
    });
    const extend = await request(`/api/platform/organisations/${expired.id}/billing`, {
      method: "PATCH",
      jar: adminJar,
      json: { trialEndsAt: new Date(Date.now() + 7 * DAY).toISOString() },
    });
    expect(extend.status, extend.body).toBe(200);
    expect(await logOf(expired.id)).toEqual([["organisation", "paused", "trialing", "platform_admin"]]);

    const exempt = await createOrg({ billingStatus: "paused", pausedReason: "trial_expired", billingExempt: true });
    const end = await request(`/api/platform/organisations/${exempt.id}/billing`, {
      method: "PATCH",
      jar: adminJar,
      json: { exempt: false },
    });
    expect(end.status, end.body).toBe(200);
    expect(await logOf(exempt.id)).toEqual([["organisation", "paused", "trialing", "platform_admin"]]);
  });

  it("Stripe: a failed payment, the payment, the end of the subscription", async () => {
    const org = await createOrg({ plan: "starter" });
    const sub = { id: org.stripeSubscriptionId!, customer: org.stripeCustomerId!, orgId: org.id, plan: "starter" as const };
    const t = unix();
    const inv = invoice({ subscription: sub.id, customer: sub.customer });
    await deliver(event("invoice.payment_failed", inv, { created: t }));
    await deliver(event("invoice.paid", { ...inv, status: "paid" }, { created: t + 60 }));
    await deliver(event("customer.subscription.deleted", subscription({ ...sub, status: "canceled" }), { created: t + 120 }));
    expect((await orgRow(org.id)).billingStatus).toBe("cancelled");
    expect(await logOf(org.id)).toEqual([
      ["organisation", "active", "past_due", "stripe"],
      ["organisation", "past_due", "active", "stripe"],
      ["organisation", "active", "cancelled", "stripe", "subscription_ended"],
    ]);
    const [first] = await db.select().from(schema.billingStatusLog).where(eq(schema.billingStatusLog.orgId, org.id)).orderBy(asc(schema.billingStatusLog.createdAt));
    // The moment the payment failed at Stripe.
    expect(first.changedAt.getTime()).toBe(t * 1000);
  });

  it("the cron: a trial that ran out, a payment 14 days overdue", async () => {
    const trialEnd = new Date(Date.now() - 2 * 3_600_000);
    const trial = await createTrialOrg(trialEnd);
    const overdue = await createOrg({ billingStatus: "past_due", pastDueSince: new Date(Date.now() - 15 * DAY) });
    await billing.cron.runBillingCron(new Date());
    expect(await logOf(trial.id)).toEqual([["organisation", "trialing", "paused", "cron", "trial_expired"]]);
    expect(await logOf(overdue.id)).toEqual([["organisation", "past_due", "paused", "cron", "payment_failed"]]);
    const [row] = await db.select().from(schema.billingStatusLog).where(eq(schema.billingStatusLog.orgId, trial.id));
    expect(row.changedAt.getTime()).toBe(trialEnd.getTime());
    // A second run changes nothing and writes nothing.
    await billing.cron.runBillingCron(new Date());
    expect(await logOf(trial.id)).toHaveLength(1);
  });

  it("deleting an organisation, by the platform and as an unconfirmed sign-up", async () => {
    const org = await createOrg({ billingStatus: "cancelled", stripeSubscriptionStatus: "canceled" });
    const { restaurant } = await createOrgRestaurant(org.id, { status: "archived" });
    const erased = await request(`/api/platform/organisations/${org.id}`, {
      method: "DELETE",
      jar: adminJar,
      json: { confirmName: org.name },
    });
    expect(erased.status, erased.body).toBe(200);
    expect(await logOf(org.id)).toEqual([["organisation", "cancelled", "deleted", "platform_admin"]]);
    expect(await logOf(restaurant.id)).toEqual([["restaurant", "archived", "deleted", "platform_admin"]]);

    const old = new Date(Date.now() - 10 * DAY);
    const unconfirmed = await createTrialOrg(new Date(Date.now() + 4 * DAY), { createdAt: old });
    const { restaurant: draft } = await createOrgRestaurant(unconfirmed.id, { status: "setup", bookingPageActive: false });
    const [user] = await db
      .insert(schema.users)
      .values({ orgId: unconfirmed.id, email: uniqueEmail("log-unconfirmed"), firstName: "U", lastName: "N", role: "org_owner", passwordHash: "-", createdAt: old })
      .returning();
    expect(user.emailVerifiedAt).toBeNull();
    expect(await removeUnconfirmedSignups(new Date())).toContain(unconfirmed.id);
    expect(await logOf(unconfirmed.id)).toEqual([["organisation", "trialing", "deleted", "cron"]]);
    expect(await logOf(draft.id)).toEqual([["restaurant", "setup", "deleted", "cron"]]);
  });
});

describe("the platform overview counts from the log", () => {
  let overview: PlatformOverview;
  let deletedOrgId: string;
  let backAgainId: string;

  beforeAll(async () => {
    await resetDb();
    forgetLogins();
    const admin = await createPlatformAdmin();
    adminJar = await login(admin.email, admin.password);

    // Signed up, then deleted by the platform: it still signed up.
    const res = await request("/api/signup", {
      json: {
        firstName: "Gerd",
        lastName: "Gone",
        email: uniqueEmail("log-gone"),
        password: "Sicheres-Passwort-1",
        restaurantName: "Bald Weg",
        slug: uniqueSlug("log-gone"),
      },
    });
    expect(res.status, res.body).toBe(201);
    const [r] = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, res.json<{ restaurantId: string }>().restaurantId));
    deletedOrgId = r.orgId!;
    const [gone] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, deletedOrgId));
    const erased = await request(`/api/platform/organisations/${deletedOrgId}`, {
      method: "DELETE",
      jar: adminJar,
      json: { confirmName: gone.name },
    });
    expect(erased.status, erased.body).toBe(200);

    // The trial ran out (the cron pauses it), then the platform extended it:
    // trialing again now, and still one trial that ended in the chart.
    const back = await createTrialOrg(new Date(Date.now() - 3_600_000));
    backAgainId = back.id;
    await billing.cron.runBillingCron(new Date());
    expect((await orgRow(back.id)).billingStatus).toBe("paused");
    const extend = await request(`/api/platform/organisations/${back.id}/billing`, {
      method: "PATCH",
      jar: adminJar,
      json: { trialEndsAt: new Date(Date.now() + 7 * DAY).toISOString() },
    });
    expect(extend.status, extend.body).toBe(200);

    const o = await request("/api/platform/overview", { jar: adminJar });
    expect(o.status).toBe(200);
    overview = o.json<PlatformOverview>();
  }, 180_000);

  it("says since when the log runs", () => {
    expect(overview.statusLog.since).not.toBeNull();
    expect(Date.now() - new Date(overview.statusLog.since!).getTime()).toBeLessThan(10 * 60_000);
  });

  it("a deleted organisation still counts as a sign-up", () => {
    const row = overview.signups.organisations.find((o) => o.orgId === deletedOrgId);
    expect(row).toMatchObject({ deleted: true, status: null, source: "log", name: "Gelöschte Organisation" });
    expect(overview.signups.total).toBe(2);
  });

  it("a trial that ended and was given back still counts as churn", () => {
    const rows = overview.churn.rows.filter((r) => r.orgId === backAgainId);
    expect(rows).toEqual([expect.objectContaining({ kind: "trial_expired", source: "log", deleted: false })]);
    expect(overview.churn.months.reduce((sum, m) => sum + m.trialExpired, 0)).toBe(1);
  });
});
