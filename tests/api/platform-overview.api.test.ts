/**
 * The numbers of the platform area: GET /api/platform/overview and
 * GET /api/platform/billing, and the platform-wide replay of a failed Stripe
 * event. Who may call them, what an empty platform answers, exact numbers
 * against a world built here, and the seed world against plain SQL.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { forgetLogins, login } from "../helpers/auth";
import { createOrg, createOrgRestaurant, createTrialOrg, grantCredits, setMonthsOver, setUsage } from "../helpers/billing";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createRestaurant, createUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { sessionOf } from "../helpers/roles";
import type { PlatformBilling, PlatformOverview } from "@/lib/platform/overview";

const DAY = 86_400_000;
const days = (n: number) => new Date(Date.now() + n * DAY);
const body = <T>(res: TestResponse) => res.json<T>();

const overviewOf = async (jar: CookieJar) => {
  const res = await request("/api/platform/overview", { jar });
  expect(res.status).toBe(200);
  return body<PlatformOverview>(res);
};
const billingOf = async (jar: CookieJar) => {
  const res = await request("/api/platform/billing", { jar });
  expect(res.status).toBe(200);
  return body<PlatformBilling>(res);
};

async function failedEvent(id: string, object: Record<string, unknown>): Promise<void> {
  await db.insert(schema.stripeEvents).values({
    id,
    // A type the webhook does not handle: a replay ends as "ignored".
    type: "billing_portal.session.created",
    objectId: String(object.id),
    status: "failed",
    error: "probe: handler failed",
    attempts: 2,
    processedAt: new Date(),
    payload: {
      id,
      object: "event",
      type: "billing_portal.session.created",
      created: Math.floor(Date.now() / 1000),
      data: { object },
    },
  });
}

describe("an empty platform", () => {
  let admin: CookieJar;

  beforeAll(async () => {
    await resetDb();
    forgetLogins();
    admin = await sessionOf(await createUser({ role: "platform_admin" }));
  }, 120_000);

  it("the overview answers zeros and empty lists, with full axes", async () => {
    const o = await overviewOf(admin);
    expect(o.totals).toEqual({ organisations: 0, restaurants: 0 });
    expect(o.mrr).toMatchObject({ cents: 0, subscriptions: 0, planCents: 0, addonCents: 0, addonSubscriptions: 0 });
    expect(o.mrr.byPlan.map((p) => [p.id, p.name, p.subscriptions, p.cents])).toEqual([
      ["starter", "Starter", 0, 0],
      ["pro", "Pro", 0, 0],
      ["kette", "Max", 0, 0],
    ]);
    expect(o.packs).toEqual({ purchases: 0, credits: 0, packs: 0, cents: 0 });
    expect(o.trials).toEqual({ running: 0, windowDays: 14, endingSoon: [] });
    expect(o.signups.weeks).toHaveLength(12);
    expect(o.signups.weeks.every((w) => w.count === 0 && w.isoWeek >= 1 && w.isoWeek <= 53)).toBe(true);
    expect(o.signups.total).toBe(0);
    expect(o.churn.months).toHaveLength(6);
    expect(o.churn.months.every((m) => m.cancelled === 0 && m.trialExpired === 0)).toBe(true);
    for (const list of [o.pastDue, o.churn.rows, o.usage, o.health, o.overLimit, o.failedEvents, o.exempt]) {
      expect(list).toEqual([]);
    }
    // Nothing a page could render as NaN.
    expect(JSON.stringify(o)).not.toMatch(/NaN|Infinity/);
  });

  it("the billing list is empty and the MRR is 0", async () => {
    const b = await billingOf(admin);
    expect(b.organisations).toEqual([]);
    expect(b.failedEvents).toEqual([]);
    expect(b.mrr.cents).toBe(0);
    expect(b.mrr.subscriptions).toBe(0);
  });
});

describe("a platform with every billing state", () => {
  let admin: CookieJar;
  let support: CookieJar;
  let orgOwner: CookieJar;
  let restaurantOwner: CookieJar;
  const ids: Record<string, string> = {};
  const restaurants: Record<string, string> = {};
  let ownerLogin: Date;
  let deviceSeen: Date;
  let newestReservation: Date;

  beforeAll(async () => {
    await resetDb();
    forgetLogins();
    admin = await sessionOf(await createUser({ role: "platform_admin" }));
    support = await sessionOf(await createUser({ role: "platform_support" }));

    const make = async (key: string, overrides: Parameters<typeof createOrg>[0] = {}) => {
      const org = await createOrg({ name: `Org ${key}`, ...overrides });
      ids[key] = org.id;
      return org;
    };

    // Paying: 8 + (28 + 5) + 58 + 28 + 8 + 8 = 143 EUR from six subscriptions.
    await make("starter");
    await make("pro-loyalty", { plan: "pro", addonLoyalty: true });
    await make("past-due", { plan: "kette", billingStatus: "past_due", pastDueSince: days(-3) });
    await make("cancelling", { plan: "pro", cancelAtPeriodEnd: true, currentPeriodEnd: days(5) });
    // The downgrade was due yesterday: Starter applies, cron or not.
    await make("downgraded", { plan: "pro", pendingPlan: "starter", pendingPlanFrom: days(-1) });
    // The add-on ended last week.
    await make("addon-ended", { addonLoyalty: true, addonLoyaltyEndedAt: days(-7) });

    // Not paying.
    await make("past-due-expired", { billingStatus: "past_due", pastDueSince: days(-20) });
    const trialSoon = await createTrialOrg(days(3), { name: "Org trial-soon" });
    ids["trial-soon"] = trialSoon.id;
    const trialLater = await createTrialOrg(days(30), { name: "Org trial-later" });
    ids["trial-later"] = trialLater.id;
    // Stored as trialing; the trial ran out two days ago.
    const trialOver = await createTrialOrg(days(-2), { name: "Org trial-over" });
    ids["trial-over"] = trialOver.id;
    await make("exempt", { plan: "kette", billingExempt: true, foundingPartner: true });
    await make("no-subscription", { stripeSubscriptionId: null, stripeSubscriptionStatus: null });
    await make("cancelled", {
      billingStatus: "cancelled",
      pausedAt: days(-40),
      pausedReason: "subscription_ended",
      stripeSubscriptionStatus: "canceled",
    });
    // Signed up three weeks ago, and long before the chart starts.
    await db.update(schema.organisations).set({ createdAt: days(-21) }).where(eq(schema.organisations.id, ids["pro-loyalty"]));
    await db.update(schema.organisations).set({ createdAt: days(-150) }).where(eq(schema.organisations.id, ids.cancelled));

    // Restaurants.
    const main = await createOrgRestaurant(ids.starter, { name: "Haus Starter" });
    restaurants.starter = main.restaurant.id;
    restaurants.off = (await createOrgRestaurant(ids["pro-loyalty"], { name: "Haus Aus", bookingPageActive: false })).restaurant.id;
    restaurants.locked = (await createOrgRestaurant(ids["pro-loyalty"], { name: "Haus Gesperrt", status: "suspended" })).restaurant.id;
    restaurants.paused = (await createOrgRestaurant(ids["trial-over"], { name: "Haus Pausiert" })).restaurant.id;
    restaurants.kept = (await createOrgRestaurant(ids.downgraded, { name: "Haus Bleibt" })).restaurant.id;
    restaurants.over = (await createOrgRestaurant(ids.downgraded, { name: "Haus Zuviel", overPlanLimit: true })).restaurant.id;
    restaurants.exempt = (await createOrgRestaurant(ids.exempt, { name: "Haus Frei" })).restaurant.id;
    restaurants.orphan = (await createRestaurant({ name: "Haus Ohne Organisation" })).id;

    // Org starter: closed in the third month above the limit, two counted reservations on record.
    await setMonthsOver(ids.starter, 2);
    await setUsage(ids.starter, { used: 50, overage: 10 });
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurants.starter, firstName: "Gesa", lastName: "Gast", email: uniqueEmail("guest") })
      .returning();
    const period = `${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()).slice(0, 7)}-01`;
    const made = await db
      .insert(schema.reservations)
      .values(
        [0, 1, 2].map((i) => ({
          restaurantId: restaurants.starter,
          guestId: guest.id,
          date: new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10),
          time: `18:0${i}`,
          partySize: 2,
          status: "confirmed" as const,
          createdAt: new Date(Date.now() - i * 3_600_000),
        })),
      )
      .returning();
    newestReservation = made[0].createdAt;
    await db.insert(schema.reservationUsage).values([
      { reservationId: made[0].id, orgId: ids.starter, restaurantId: restaurants.starter, period, bucket: "plan" },
      { reservationId: made[1].id, orgId: ids.starter, restaurantId: restaurants.starter, period, bucket: "overage" },
      // Cancelled before its start: released, not counted.
      { reservationId: made[2].id, orgId: ids.starter, restaurantId: restaurants.starter, period, bucket: "plan", releasedAt: new Date() },
    ]);

    // One purchase of two packs this month; an admin correction is not a sale.
    await grantCredits(ids["pro-loyalty"], 100);
    await db
      .insert(schema.creditLedger)
      .values({ orgId: ids["addon-ended"], delta: 50, reason: "admin", balanceAfter: 50, note: "Kulanz" });
    await db.update(schema.organisations).set({ packCredits: 50 }).where(eq(schema.organisations.id, ids["addon-ended"]));

    // People.
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurants.starter, orgId: ids.starter });
    restaurantOwner = await sessionOf(owner);
    orgOwner = await sessionOf(await createUser({ role: "org_owner", orgId: ids["pro-loyalty"] }));
    ownerLogin = new Date(Date.now() - 2 * DAY);
    await db.update(schema.users).set({ lastLoginAt: ownerLogin }).where(eq(schema.users.id, owner.user.id));
    // The owner's tablet talked to the server an hour ago.
    deviceSeen = new Date(Date.now() - 3_600_000);
    await db.insert(schema.staffDevices).values({
      userId: owner.user.id,
      restaurantId: restaurants.starter,
      fingerprint: "platform-overview-test",
      name: "Tablet",
      lastSeenAt: deviceSeen,
    });

    // Failed webhook events: one that names an organisation, one that names nobody.
    const [starter] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, ids.starter));
    await failedEvent("evt_test_overview_matched", { id: "bps_test_1", customer: starter.stripeCustomerId });
    await failedEvent("evt_test_overview_unmatched", { id: "bps_test_2" });
    await db.insert(schema.stripeEvents).values({ id: "evt_test_overview_ok", type: "invoice.paid", status: "processed" });
  }, 180_000);

  describe("who may call", () => {
    const routes = [
      { method: "GET", path: "/api/platform/overview", support: 200 },
      { method: "GET", path: "/api/platform/billing", support: 200 },
      // An event id that does not exist: an allowed caller gets 404, never a change.
      { method: "POST", path: "/api/platform/billing/replay", json: { eventId: "evt_does_not_exist" }, admin: 404, support: 403 },
    ] as const;

    for (const route of routes) {
      const call = (jar?: CookieJar) =>
        request(route.path, { method: route.method, jar, ...("json" in route ? { json: route.json } : {}) });

      it(`${route.method} ${route.path}`, async () => {
        expect((await call(admin)).status).toBe("admin" in route ? route.admin : 200);
        expect((await call(support)).status).toBe(route.support);
        expect((await call(orgOwner)).status).toBe(403);
        expect((await call(restaurantOwner)).status).toBe(403);
        const anonymous = await call();
        expect(anonymous.status).toBe(401);
        expect(anonymous.body).not.toContain("Org starter");
      });
    }

    it("a refused caller learns nothing about organisations", async () => {
      const res = await request("/api/platform/billing", { jar: orgOwner });
      expect(res.body).not.toContain("Org ");
    });
  });

  describe("the numbers", () => {
    let o: PlatformOverview;
    let b: PlatformBilling;
    const org = (key: string) => b.organisations.find((x) => x.id === ids[key])!;
    const house = (key: string) => o.health.find((x) => x.id === restaurants[key])!;

    beforeAll(async () => {
      o = await overviewOf(admin);
      b = await billingOf(admin);
    });

    it("MRR counts live subscriptions that are active or past due, plan price plus add-on", () => {
      expect(o.mrr.cents).toBe(14_300);
      expect(o.mrr.subscriptions).toBe(6);
      expect(o.mrr.planCents).toBe(13_800);
      expect(o.mrr.addonCents).toBe(500);
      expect(o.mrr.addonSubscriptions).toBe(1);
      expect(o.mrr.byPlan.map((p) => [p.id, p.subscriptions, p.cents])).toEqual([
        ["starter", 3, 2_400],
        ["pro", 2, 5_600],
        ["kette", 1, 5_800],
      ]);
      // Both pages share one calculation.
      expect(b.mrr).toEqual(o.mrr);
      expect(b.organisations.reduce((sum, x) => sum + x.mrrCents, 0)).toBe(14_300);
    });

    it("says per organisation whether and what it pays", () => {
      const paying = Object.fromEntries(Object.keys(ids).map((key) => [key, [org(key).paying, org(key).mrrCents]]));
      expect(paying).toEqual({
        starter: [true, 800],
        "pro-loyalty": [true, 3_300],
        "past-due": [true, 5_800],
        cancelling: [true, 2_800],
        downgraded: [true, 800],
        "addon-ended": [true, 800],
        "past-due-expired": [false, 0],
        "trial-soon": [false, 0],
        "trial-later": [false, 0],
        "trial-over": [false, 0],
        exempt: [false, 0],
        "no-subscription": [false, 0],
        cancelled: [false, 0],
      });
    });

    it("lists organisations with plan, effective status, date, add-on, credits and restaurants", () => {
      expect(b.organisations).toHaveLength(13);
      expect(org("downgraded")).toMatchObject({
        plan: { id: "starter", name: "Starter", priceCents: 800 },
        status: "active",
        pendingPlan: null,
        restaurantCount: 2,
        restaurantLimit: 1,
        overLimitCount: 1,
      });
      expect(org("trial-over")).toMatchObject({
        status: "paused",
        storedStatus: "trialing",
        pausedReason: "trial_expired",
        next: { kind: "paused_since" },
      });
      expect(org("past-due-expired")).toMatchObject({ status: "paused", storedStatus: "past_due", pausedReason: "payment_failed" });
      expect(org("past-due").next.kind).toBe("pauses");
      expect(new Date(org("past-due").next.at!).getTime()).toBeCloseTo(Date.now() + 11 * DAY, -5);
      expect(org("cancelling").next.kind).toBe("ends");
      expect(org("trial-soon").next.kind).toBe("trial_ends");
      expect(org("cancelled").next.kind).toBe("ended_since");
      expect(org("exempt")).toMatchObject({ exempt: true, foundingPartner: true, restaurantLimit: null, next: { kind: "none", at: null } });
      expect(org("pro-loyalty")).toMatchObject({ addon: { booked: true, endedAt: null }, packCredits: 100, restaurantCount: 2, restaurantLimit: 2 });
      expect(org("addon-ended").addon).toMatchObject({ booked: false });
      expect(org("addon-ended").addon.endedAt).not.toBeNull();
      // No Stripe ids leave the server.
      expect(JSON.stringify(b)).not.toMatch(/cus_fixture|sub_fixture/);
    });

    it("packs sold this month are a one-time figure next to the MRR", () => {
      expect(o.packs).toEqual({ purchases: 1, credits: 100, packs: 2, cents: 2_000 });
    });

    it("trials ending within 14 days, and all running trials", () => {
      expect(o.trials.running).toBe(2);
      expect(o.trials.endingSoon.map((t) => [t.orgId, t.daysLeft])).toEqual([[ids["trial-soon"], 3]]);
    });

    it("past-due organisations with the day online booking pauses", () => {
      expect(o.pastDue.map((p) => p.orgId)).toEqual([ids["past-due"]]);
      const [row] = o.pastDue;
      expect(new Date(row.pausesAt!).getTime() - new Date(row.pastDueSince!).getTime()).toBe(14 * DAY);
      expect(row.mrrCents).toBe(5_800);
    });

    it("signups per ISO week over twelve weeks", () => {
      expect(o.signups.weeks).toHaveLength(12);
      // Thirteen organisations: one from 150 days ago is outside the chart.
      expect(o.signups.total).toBe(12);
      expect(o.signups.weeks[11].count).toBe(11);
      expect(o.signups.weeks[8].count).toBe(1);
      expect(o.signups.organisations).toHaveLength(12);
      expect(o.signups.organisations.some((x) => x.orgId === ids.cancelled)).toBe(false);
      for (let i = 1; i < 12; i++) {
        const gap = Date.parse(o.signups.weeks[i].weekStart) - Date.parse(o.signups.weeks[i - 1].weekStart);
        expect(gap).toBe(7 * DAY);
      }
      expect(new Date(`${o.signups.weeks[0].weekStart}T12:00:00Z`).getUTCDay()).toBe(1);
    });

    it("churn: ended and scheduled cancellations, payment pauses and expired trials by month", () => {
      const kinds = Object.fromEntries(o.churn.rows.map((r) => [r.orgId, r.kind]));
      expect(kinds).toEqual({
        [ids.cancelled]: "cancelled",
        [ids.cancelling]: "scheduled",
        [ids["past-due-expired"]]: "payment_failed",
        [ids["trial-over"]]: "trial_expired",
      });
      expect(o.churn.months.reduce((sum, m) => sum + m.cancelled, 0)).toBe(3);
      expect(o.churn.months.reduce((sum, m) => sum + m.trialExpired, 0)).toBe(1);
      for (const row of o.churn.rows) {
        expect(o.churn.months.some((m) => m.month === row.month)).toBe(true);
      }
    });

    it("usage against the quota per organisation and per restaurant", () => {
      const usage = (key: string) => o.usage.find((u) => u.orgId === ids[key])!;
      expect(usage("starter").usage).toMatchObject({
        metered: true,
        phase: "stopped",
        quota: 50,
        used: 60,
        monthsOver: 2,
        graceLeft: 0,
        counted: 2,
      });
      expect(usage("starter").restaurants).toEqual([{ id: restaurants.starter, name: "Haus Starter", counted: 2 }]);
      expect(usage("pro-loyalty").usage).toMatchObject({ metered: true, phase: "plan", quota: 200, used: 0 });
      expect(usage("past-due").usage).toMatchObject({ metered: false, unmeteredReason: "unlimited", quota: null });
      expect(usage("exempt").usage).toMatchObject({ metered: false, unmeteredReason: "exempt" });
      expect(usage("trial-soon").usage).toMatchObject({ metered: false, unmeteredReason: "trial" });
      expect(usage("trial-over").usage).toMatchObject({ metered: false, unmeteredReason: "paused" });
      // Metered organisations come first, the fullest on top.
      expect(o.usage[0].orgId).toBe(ids.starter);
    });

    it("health per restaurant: last reservation, last login, booking page and why it is closed", () => {
      expect(o.health).toHaveLength(8);
      expect(house("starter")).toMatchObject({
        orgId: ids.starter,
        orgName: "Org starter",
        lastReservationAt: newestReservation.toISOString(),
        lastStaffLoginAt: ownerLogin.toISOString(),
        lastDeviceSeenAt: deviceSeen.toISOString(),
        booking: { open: false, reasons: ["quota"] },
      });
      expect(house("off").booking).toMatchObject({ open: false, reasons: ["restaurant_off"] });
      expect(house("locked").booking).toMatchObject({ open: false, reasons: ["platform_lock"] });
      expect(house("paused").booking).toEqual({ open: false, reasons: ["paused"], pausedReason: "trial_expired" });
      expect(house("over").booking).toMatchObject({ open: false, reasons: ["over_plan_limit"] });
      expect(house("kept").booking).toMatchObject({ open: true, reasons: [] });
      expect(house("exempt").booking.open).toBe(true);
      expect(house("orphan")).toMatchObject({ orgId: null, orgName: null, lastReservationAt: null, lastStaffLoginAt: null, lastDeviceSeenAt: null, booking: { open: true } });
    });

    it("restaurants over the plan limit, exempt accounts and failed webhook events", () => {
      expect(o.overLimit.map((r) => r.id)).toEqual([restaurants.over]);
      expect(o.exempt).toEqual([
        { orgId: ids.exempt, name: "Org exempt", plan: "Max", foundingPartner: true, restaurantCount: 1 },
      ]);
      const events = Object.fromEntries(o.failedEvents.map((e) => [e.id, [e.orgId, e.orgName, e.attempts, e.error]]));
      expect(events).toEqual({
        evt_test_overview_matched: [ids.starter, "Org starter", 2, "probe: handler failed"],
        evt_test_overview_unmatched: [null, null, 2, "probe: handler failed"],
      });
      expect(b.failedEvents).toEqual(o.failedEvents);
    });
  });

  describe("switches and the numbers", () => {
    it("an organisation with a running subscription cannot be exempted; one on its trial can, and comes back", async () => {
      const patch = (org: string, exempt: boolean) =>
        request(`/api/platform/organisations/${ids[org]}/billing`, { method: "PATCH", jar: admin, json: { exempt } });
      // The owner would read "keine Kosten" while the subscription keeps
      // charging (PL-012): refused, and the MRR stays what it is.
      const refused = await patch("pro-loyalty", true);
      expect(refused.status).toBe(409);
      expect(refused.json<{ code: string }>().code).toBe("EXEMPT_NEEDS_NO_SUBSCRIPTION");
      let o = await overviewOf(admin);
      expect(o.mrr.cents).toBe(14_300);
      expect(o.exempt.map((x) => x.orgId)).toEqual([ids.exempt]);

      expect((await patch("trial-later", true)).status).toBe(200);
      o = await overviewOf(admin);
      expect(o.mrr.cents).toBe(14_300);
      expect(o.exempt.map((x) => x.orgId).sort()).toEqual([ids.exempt, ids["trial-later"]].sort());
      // Exempt wins over the restaurant's lock? No: the platform lock stays.
      expect(o.health.find((r) => r.id === restaurants.locked)!.booking.reasons).toEqual(["platform_lock"]);

      expect((await patch("trial-later", false)).status).toBe(200);
      o = await overviewOf(admin);
      expect(o.mrr.cents).toBe(14_300);
      expect(o.exempt.map((x) => x.orgId)).toEqual([ids.exempt]);
    });

    it("platform support cannot change billing", async () => {
      const res = await request(`/api/platform/organisations/${ids.starter}/billing`, {
        method: "PATCH",
        jar: support,
        json: { exempt: true },
      });
      expect(res.status).toBe(403);
      expect((await billingOf(admin)).organisations.find((x) => x.id === ids.starter)!.exempt).toBe(false);
    });

    it("replaying a failed event takes it off the list, through either route", async () => {
      const own = await request(`/api/platform/organisations/${ids.starter}/billing/replay`, {
        method: "POST",
        jar: admin,
        json: { eventId: "evt_test_overview_matched" },
      });
      expect(own.status).toBe(200);
      const wide = await request("/api/platform/billing/replay", {
        method: "POST",
        jar: admin,
        json: { eventId: "evt_test_overview_unmatched" },
      });
      expect(wide.status).toBe(200);
      expect(body<{ ignored?: boolean }>(wide).ignored).toBe(true);
      expect((await overviewOf(admin)).failedEvents).toEqual([]);

      // Only failed events can be replayed, and the id is validated.
      const again = await request("/api/platform/billing/replay", {
        method: "POST",
        jar: admin,
        json: { eventId: "evt_test_overview_unmatched" },
      });
      expect(again.status).toBe(409);
      const invalid = await request("/api/platform/billing/replay", { method: "POST", jar: admin, json: { eventId: "'; drop" } });
      expect(invalid.status).toBe(400);
    });
  });
});

describe("the seed world", () => {
  let o: PlatformOverview;
  let b: PlatformBilling;

  beforeAll(async () => {
    await resetDb({ seed: true });
    forgetLogins();
    const admin = await login("admin@platzeo.test", "platzeo-local-staff");
    o = await overviewOf(admin);
    b = await billingOf(admin);
  }, 300_000);

  it("MRR equals what plain SQL adds up", async () => {
    // A founding partner pays the plan 30 % less, the add-on in full
    // (S3PR-03, S3B2-01).
    const [row] = await sql<{ cents: number; subs: number; partners: number }[]>`
      SELECT COALESCE(SUM(
               round(CASE COALESCE(CASE WHEN pending_plan IS NOT NULL AND pending_plan_from <= now() THEN pending_plan END, plan)
                       WHEN 'starter' THEN 800 WHEN 'pro' THEN 2800 ELSE 5800 END
                     * CASE WHEN founding_partner THEN 70 ELSE 100 END / 100.0)
               + CASE WHEN addon_loyalty AND (addon_loyalty_ended_at IS NULL OR addon_loyalty_ended_at > now())
                   THEN 500 ELSE 0 END), 0)::int AS cents,
             count(*)::int AS subs,
             count(*) FILTER (WHERE founding_partner)::int AS partners
      FROM organisations
      WHERE NOT billing_exempt
        AND stripe_subscription_id IS NOT NULL
        AND stripe_subscription_status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused')
        AND (billing_status = 'active'
             OR (billing_status = 'past_due' AND COALESCE(past_due_since, now()) + interval '14 days' > now()))`;
    expect(row.subs).toBeGreaterThan(0);
    // The seed has a paying founding partner, so the discount is in the sum.
    expect(row.partners).toBeGreaterThan(0);
    expect(o.mrr.foundingPartners).toBe(row.partners);
    expect(o.mrr.cents).toBe(row.cents);
    expect(o.mrr.subscriptions).toBe(row.subs);
    expect(b.mrr.cents).toBe(row.cents);
  });

  it("covers every organisation and restaurant of the seed", async () => {
    const [{ orgs }] = await sql<{ orgs: number }[]>`SELECT count(*)::int AS orgs FROM organisations`;
    const [{ houses }] = await sql<{ houses: number }[]>`SELECT count(*)::int AS houses FROM restaurants`;
    expect(o.totals).toEqual({ organisations: orgs, restaurants: houses });
    expect(b.organisations).toHaveLength(orgs);
    expect(o.usage).toHaveLength(orgs);
    expect(o.health).toHaveLength(houses);
  });

  it("usage per organisation equals the counters and the usage rows", async () => {
    const counters = await sql<{ org_id: string; used: number; overage: number }[]>`
      SELECT org_id, used, overage FROM billing_periods
      WHERE period = date_trunc('month', now() AT TIME ZONE 'Europe/Berlin')::date`;
    const counted = await sql<{ org_id: string; n: number }[]>`
      SELECT org_id, count(*)::int AS n FROM reservation_usage
      WHERE period = date_trunc('month', now() AT TIME ZONE 'Europe/Berlin')::date AND released_at IS NULL
      GROUP BY org_id`;
    for (const row of o.usage) {
      const counter = counters.find((c) => c.org_id === row.orgId);
      expect(row.usage.used, row.name).toBe((counter?.used ?? 0) + (counter?.overage ?? 0));
      expect(row.usage.counted, row.name).toBe(counted.find((c) => c.org_id === row.orgId)?.n ?? 0);
    }
  });

  it("names the seeded special cases", () => {
    const house = (slug: string) => o.health.find((r) => r.slug === slug)!;
    expect(house("kleine-stube").booking).toMatchObject({ open: false, reasons: ["over_plan_limit"] });
    expect(house("grillhaus-feuerstelle").booking).toMatchObject({ open: false, reasons: ["platform_lock"] });
    expect(house("biergarten-am-see").booking).toMatchObject({ open: false, reasons: ["restaurant_off"] });
    expect(house("imbiss-zur-post").booking).toMatchObject({ open: false, reasons: ["paused"] });
    // In setup: nothing to book, and the platform says so (it said "offen", PL-004).
    expect(house("zum-loewen")).toMatchObject({ orgId: null, booking: { open: false, reasons: ["setup"] } });
    expect(house("alte-muehle").lastReservationAt).not.toBeNull();
    expect(house("alte-muehle").lastStaffLoginAt).not.toBeNull();
    expect(o.overLimit.map((r) => r.slug)).toEqual(["kleine-stube"]);
    expect(o.exempt.map((x) => x.name)).toEqual(["Landgasthof Zur Linde"]);
    expect(o.failedEvents).toEqual([]);
    expect(b.organisations.find((x) => x.name === "Wirtshausgruppe Rhein-Main GmbH")).toMatchObject({
      plan: { name: "Max" },
      restaurantCount: 3,
      restaurantLimit: 3,
    });
  });
});
