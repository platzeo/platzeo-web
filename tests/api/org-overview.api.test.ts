/**
 * GET /api/platform/my-organisation: the overview an organisation owner sees
 * of their own locations, plan and team.
 *
 * Who may call it, that nobody gets at another organisation through it, the
 * exact numbers against a world built here, every state of the booking page,
 * an organisation with one restaurant and with none, and the seed world
 * against plain SQL.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { forgetLogins, login, staffRequest } from "../helpers/auth";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import {
  createBookableRestaurant,
  createStaffToken,
  createUser,
  type Restaurant,
  type TestUser,
} from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { billingPeriodFor, billingPeriodResetAt, previousBillingPeriod } from "@/lib/billing/time";
import { addDaysStr, todayStr } from "@/lib/dates";
import type { OrganisationOverviewData } from "@/lib/organisation/overview";

const PATH = "/api/platform/my-organisation";
const DAY = 86_400_000;

type Organisation = typeof schema.organisations.$inferSelect;
type OrganisationInsert = Partial<typeof schema.organisations.$inferInsert>;
type ReservationStatus = (typeof schema.reservationStatusEnum.enumValues)[number];

const jarOf = (user: TestUser) => login(user.email, user.password);
const overviewOf = async (jar: CookieJar): Promise<OrganisationOverviewData> => {
  const res = await request(PATH, { jar });
  expect(res.status).toBe(200);
  return res.json<OrganisationOverviewData>();
};
const code = (res: TestResponse) => res.json<{ code?: string }>().code;

/** An organisation that pays for its plan, like a customer with a subscription. */
async function createOrg(name: string, overrides: OrganisationInsert = {}): Promise<Organisation> {
  const id = Math.random().toString(36).slice(2, 10);
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name,
      billingEmail: uniqueEmail("billing"),
      plan: "pro",
      billingStatus: "active",
      trialEndsAt: null,
      stripeCustomerId: `cus_fixture_${id}`,
      stripeSubscriptionId: `sub_fixture_${id}`,
      stripeSubscriptionStatus: "active",
      currentPeriodEnd: new Date(Date.now() + 20 * DAY),
      ...overrides,
    })
    .returning();
  return org;
}

async function createLocation(
  orgId: string,
  name: string,
  daysOld: number,
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<Restaurant> {
  const { restaurant } = await createBookableRestaurant({
    orgId,
    name,
    city: "Mainz",
    createdAt: new Date(Date.now() - daysOld * DAY),
    ...overrides,
  });
  return restaurant;
}

async function createGuest(restaurantId: string) {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Greta", lastName: "Gast", email: uniqueEmail("guest") })
    .returning();
  return guest;
}

async function reserve(
  restaurantId: string,
  guestId: string,
  date: string,
  status: ReservationStatus,
  partySize: number,
) {
  const [row] = await db
    .insert(schema.reservations)
    .values({ restaurantId, guestId, date, time: "19:00", partySize, status, source: "online" })
    .returning();
  return row;
}

async function setUsage(
  orgId: string,
  values: { used?: number; packUsed?: number; overage?: number; quota?: number },
  period = billingPeriodFor(),
) {
  await db
    .insert(schema.billingPeriods)
    .values({ orgId, period, ...values })
    .onConflictDoUpdate({
      target: [schema.billingPeriods.orgId, schema.billingPeriods.period],
      set: values,
    });
}

const patchOrg = (orgId: string, values: OrganisationInsert) =>
  db.update(schema.organisations).set(values).where(eq(schema.organisations.id, orgId));
const patchRestaurant = (id: string, values: Partial<typeof schema.restaurants.$inferInsert>) =>
  db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, id));

describe("a world of two organisations", () => {
  const today = todayStr();
  let orgA: Organisation;
  let orgB: Organisation;
  let a1: Restaurant;
  let a2: Restaurant;
  let b1: Restaurant;
  let ownerA: TestUser;
  let ownerB: TestUser;
  let restaurantOwner: TestUser;
  let manager: TestUser;
  let host: TestUser;
  let custom: TestUser;
  let invited: TestUser;
  let crossOrg: TestUser;
  let memberB: TestUser;
  let platformAdmin: TestUser;
  let platformSupport: TestUser;
  let orphanOwner: TestUser;

  beforeAll(async () => {
    await resetDb();
    forgetLogins();

    orgA = await createOrg("Organisation A GmbH");
    orgB = await createOrg("Organisation B GmbH", { plan: "starter" });
    a1 = await createLocation(orgA.id, "Haus Eins", 30);
    a2 = await createLocation(orgA.id, "Haus Zwei", 10, { city: "Wiesbaden" });
    b1 = await createLocation(orgB.id, "Fremdes Haus", 20);

    ownerA = await createUser({ role: "org_owner", orgId: orgA.id, firstName: "Olga", lastName: "Oben" });
    ownerB = await createUser({ role: "org_owner", orgId: orgB.id, firstName: "Bernd", lastName: "Fremd" });
    restaurantOwner = await createUser({
      role: "restaurant_owner",
      restaurantId: a1.id,
      orgId: orgA.id,
      firstName: "Ida",
      lastName: "Inhaberin",
    });
    // Owner of both houses, like somebody who signed up and added a second one.
    await db
      .insert(schema.userRestaurants)
      .values({ userId: restaurantOwner.user.id, restaurantId: a2.id, role: "restaurant_owner" });
    manager = await createUser({ role: "manager", restaurantId: a1.id, orgId: orgA.id, lastName: "Manager" });
    host = await createUser({ role: "host", restaurantId: a2.id, orgId: orgA.id, lastName: "Empfang" });

    // A custom role at A1; the membership row carries the fallback role.
    custom = await createUser({ role: "viewer", orgId: orgA.id, lastName: "Schicht" });
    const [role] = await db
      .insert(schema.customRoles)
      .values({ restaurantId: a1.id, name: "Schichtleitung", permissions: ["reservations.read"] })
      .returning();
    await db
      .insert(schema.userRestaurants)
      .values({ userId: custom.user.id, restaurantId: a1.id, role: "viewer", customRoleId: role.id });

    // Invited to A2, has not accepted yet.
    invited = await createUser({ role: "host", restaurantId: a2.id, orgId: orgA.id, lastName: "Neu" });
    await db.insert(schema.passwordResetTokens).values({
      userId: invited.user.id,
      token: `invite-${Math.random().toString(36).slice(2)}`,
      purpose: "invite",
      expiresAt: new Date(Date.now() + 3 * DAY),
    });

    // Works for both organisations: manager at B1, host at A1.
    crossOrg = await createUser({ role: "manager", restaurantId: b1.id, orgId: orgB.id, lastName: "Grenzgang" });
    await db
      .insert(schema.userRestaurants)
      .values({ userId: crossOrg.user.id, restaurantId: a1.id, role: "host" });
    memberB = await createUser({ role: "host", restaurantId: b1.id, orgId: orgB.id, lastName: "Nurfremd" });

    platformAdmin = await createUser({ role: "platform_admin" });
    platformSupport = await createUser({ role: "platform_support" });
    orphanOwner = await createUser({ role: "org_owner" });

    // A1 today: five that count (16 guests), a cancellation and a no-show.
    const guestA1 = await createGuest(a1.id);
    const counted = await reserve(a1.id, guestA1.id, today, "confirmed", 2);
    await reserve(a1.id, guestA1.id, today, "confirmed", 4);
    await reserve(a1.id, guestA1.id, today, "seated", 3);
    await reserve(a1.id, guestA1.id, today, "pending", 5);
    await reserve(a1.id, guestA1.id, today, "completed", 2);
    const released = await reserve(a1.id, guestA1.id, today, "cancelled", 6);
    await reserve(a1.id, guestA1.id, today, "no_show", 2);
    // Other days: a request tomorrow is open, one from yesterday is not.
    await reserve(a1.id, guestA1.id, addDaysStr(today, 1), "pending", 8);
    await reserve(a1.id, guestA1.id, addDaysStr(today, 1), "confirmed", 4);
    await reserve(a1.id, guestA1.id, addDaysStr(today, -1), "pending", 7);
    await reserve(a1.id, guestA1.id, addDaysStr(today, -1), "confirmed", 9);

    // The foreign house has numbers of its own that must never show up in A.
    const guestB1 = await createGuest(b1.id);
    await reserve(b1.id, guestB1.id, today, "confirmed", 11);
    await reserve(b1.id, guestB1.id, today, "pending", 13);

    await setUsage(orgA.id, { used: 150 });
    await setUsage(orgB.id, { used: 7 });
    const period = billingPeriodFor();
    await db.insert(schema.reservationUsage).values([
      { reservationId: counted.id, orgId: orgA.id, restaurantId: a1.id, period, bucket: "plan" },
      { reservationId: released.id, orgId: orgA.id, restaurantId: a1.id, period, bucket: "plan", releasedAt: new Date() },
    ]);
  }, 120_000);

  describe("who may read it", () => {
    it("nobody without a login", async () => {
      const res = await request(PATH);
      expect(res.status).toBe(401);
      expect(code(res)).toBe("UNAUTHENTICATED");
    });

    it("an organisation owner", async () => {
      const res = await request(PATH, { jar: await jarOf(ownerA) });
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it.each([
      ["a restaurant owner, even of every restaurant of the organisation", () => restaurantOwner],
      ["a manager", () => manager],
      ["a host", () => host],
      ["a platform admin", () => platformAdmin],
      ["platform support", () => platformSupport],
      ["an organisation owner whose account has no organisation", () => orphanOwner],
    ])("not %s", async (_label, who) => {
      const res = await request(PATH, { jar: await jarOf(who()) });
      expect(res.status).toBe(403);
      expect(code(res)).toBe("FORBIDDEN");
      expect(res.body).not.toContain("Haus Eins");
    });

    it("not a staff-app device, even one paired by the organisation owner", async () => {
      await db
        .insert(schema.userRestaurants)
        .values({ userId: ownerA.user.id, restaurantId: a2.id, role: "restaurant_owner" });
      try {
        const { token } = await createStaffToken(ownerA.user.id, { deviceForRestaurantId: a2.id });
        const res = await staffRequest(token, PATH);
        expect(res.status).toBe(403);
        expect(res.body).not.toContain("Haus Eins");
      } finally {
        await sql`delete from staff_devices where user_id = ${ownerA.user.id}`;
        await sql`delete from user_restaurants where user_id = ${ownerA.user.id}`;
      }
    });

    it("only with GET", async () => {
      const res = await request(PATH, { method: "POST", jar: await jarOf(ownerA), json: { orgId: orgB.id } });
      expect(res.status).toBe(405);
    });
  });

  describe("tenant isolation", () => {
    it("each owner gets the own organisation and nothing of the other", async () => {
      const a = await request(PATH, { jar: await jarOf(ownerA) });
      const b = await request(PATH, { jar: await jarOf(ownerB) });
      expect(a.json<OrganisationOverviewData>().organisation).toEqual({ id: orgA.id, name: "Organisation A GmbH" });
      expect(b.json<OrganisationOverviewData>().organisation).toEqual({ id: orgB.id, name: "Organisation B GmbH" });

      for (const foreign of [orgB.id, orgB.name, b1.id, b1.slug, b1.name, ownerB.email, memberB.email, memberB.user.id]) {
        expect(a.body).not.toContain(foreign);
      }
      for (const foreign of [orgA.id, orgA.name, a1.id, a1.slug, a2.id, a2.name, ownerA.email, manager.email, host.email]) {
        expect(b.body).not.toContain(foreign);
      }
    });

    it("an id in the request changes nothing", async () => {
      const jar = await jarOf(ownerA);
      const own = (await request(PATH, { jar })).body;
      for (const probe of [
        `${PATH}?orgId=${orgB.id}`,
        `${PATH}?id=${orgB.id}&organisationId=${orgB.id}&org_id=${orgB.id}`,
        `${PATH}?restaurantId=${b1.id}`,
      ]) {
        const res = await request(probe, { jar });
        expect(res.status).toBe(200);
        expect(res.body).toBe(own);
      }
      const withHeaders = await request(PATH, {
        jar,
        headers: { "x-org-id": orgB.id, "x-organisation-id": orgB.id, "x-restaurant-id": b1.id },
      });
      expect(withHeaders.body).toBe(own);
      // There is no route that takes an id either.
      expect((await request(`${PATH}/${orgB.id}`, { jar })).status).toBe(404);
    });

    it("somebody who works for both organisations shows in each with the own membership only", async () => {
      const a = await overviewOf(await jarOf(ownerA));
      const b = await overviewOf(await jarOf(ownerB));
      const inA = a.staff!.find((m) => m.userId === crossOrg.user.id)!;
      const inB = b.staff!.find((m) => m.userId === crossOrg.user.id)!;
      expect(inA.organisationWide).toBe(false);
      expect(inA.memberships).toEqual([{ restaurantId: a1.id, role: "host", roleLabel: "Empfang", custom: false }]);
      expect(inB.memberships).toEqual([{ restaurantId: b1.id, role: "manager", roleLabel: "Manager", custom: false }]);
    });

    it("the owner cannot switch into a restaurant of the other organisation", async () => {
      const jar = await jarOf(ownerA);
      const foreign = await request("/api/admin/me/restaurant", { method: "POST", jar, json: { restaurantId: b1.id } });
      expect(foreign.status).toBe(404);
      // The own one works, and the session then stands in that restaurant.
      const own = await request("/api/admin/me/restaurant", { method: "POST", jar, json: { restaurantId: a2.id } });
      expect(own.status).toBe(200);
      const me = (await request("/api/admin/me", { jar })).json<{ restaurant: { id: string } | null; via: string }>();
      expect(me.restaurant?.id).toBe(a2.id);
      expect(me.via).toBe("organisation");
    });
  });

  describe("the numbers", () => {
    it("locations: oldest first, with today's reservations, guests and open requests", async () => {
      const o = await overviewOf(await jarOf(ownerA));
      expect(o.today).toBe(today);
      expect(o.locations.map((l) => l.id)).toEqual([a1.id, a2.id]);

      expect(o.locations[0]).toEqual({
        id: a1.id,
        name: "Haus Eins",
        city: "Mainz",
        slug: a1.slug,
        status: "active",
        locked: false,
        today: {
          reservations: 5,
          covers: 16,
          byStatus: { pending: 1, confirmed: 2, seated: 1, completed: 1, cancelled: 1, noShow: 1 },
        },
        // The request of today and the one of tomorrow; yesterday's is over.
        openRequests: 2,
        booking: { open: true },
      });
      expect(o.locations[1]).toMatchObject({
        id: a2.id,
        name: "Haus Zwei",
        city: "Wiesbaden",
        today: {
          reservations: 0,
          covers: 0,
          byStatus: { pending: 0, confirmed: 0, seated: 0, completed: 0, cancelled: 0, noShow: 0 },
        },
        openRequests: 0,
        booking: { open: true },
      });
    });

    it("plan, pooled quota of the month and restaurants against the limit", async () => {
      const o = await overviewOf(await jarOf(ownerA));
      const period = billingPeriodFor();
      expect(o.billing.status).toBe("active");
      expect(o.billing.exempt).toBe(false);
      expect(o.billing.label).toBe("Aktiv");
      expect(o.billing.detail).toMatch(/^Der laufende Abrechnungszeitraum endet am \d{2}\.\d{2}\.\d{4}\.$/);
      expect(o.billing.plan).toEqual({ id: "pro", name: "Pro", reservationQuota: 200, restaurantLimit: 2 });
      expect(o.billing.pendingPlan).toBeNull();
      expect(o.billing.usage).toMatchObject({
        metered: true,
        phase: "plan",
        period,
        resetAt: billingPeriodResetAt(period).toISOString(),
        used: 150,
        quota: 200,
        planLeft: 50,
        packCredits: 0,
        packUsed: 0,
        monthsOver: 0,
        graceLeft: 40,
        // One counted, one given back by its cancellation.
        countedThisMonth: 1,
      });
      expect(o.billing.usage.periodLabel).toMatch(/^[A-ZÄÖÜ][a-zä]+ \d{4}$/);
      expect(o.billing.restaurants).toEqual({ count: 2, limit: 2, overLimit: 0 });
    });

    it("team: who has which role where, custom roles by name, open invites marked", async () => {
      const o = await overviewOf(await jarOf(ownerA));
      const staff = o.staff!;
      const row = (user: TestUser) => staff.find((m) => m.userId === user.user.id);

      // The organisation's own accounts first, then by name.
      expect(staff[0]).toEqual({
        userId: ownerA.user.id,
        firstName: "Olga",
        lastName: "Oben",
        email: ownerA.email,
        pendingInvite: false,
        organisationWide: true,
        organisationRoleLabel: "Organisationsinhaber",
        memberships: [],
      });
      expect(staff.slice(1).map((m) => m.lastName)).toEqual(
        ["Empfang", "Grenzgang", "Inhaberin", "Manager", "Neu", "Schicht"],
      );

      expect(row(restaurantOwner)!.memberships).toEqual([
        { restaurantId: a1.id, role: "restaurant_owner", roleLabel: "Inhaber", custom: false },
        { restaurantId: a2.id, role: "restaurant_owner", roleLabel: "Inhaber", custom: false },
      ]);
      expect(row(manager)!.memberships).toEqual([
        { restaurantId: a1.id, role: "manager", roleLabel: "Manager", custom: false },
      ]);
      expect(row(custom)!.memberships).toEqual([
        { restaurantId: a1.id, role: "custom", roleLabel: "Schichtleitung", custom: true },
      ]);
      expect(row(invited)).toMatchObject({ pendingInvite: true, organisationWide: false });
      expect(row(invited)!.memberships).toEqual([
        { restaurantId: a2.id, role: "host", roleLabel: "Empfang", custom: false },
      ]);
      expect(staff.filter((m) => m.pendingInvite).map((m) => m.userId)).toEqual([invited.user.id]);
      // Nobody leaks a password hash or an account role.
      expect(JSON.stringify(staff)).not.toMatch(/passwordHash|password_hash|\$2[aby]\$/);
    });
  });

  describe("the state of the booking page", () => {
    const stateOf = async () => {
      const o = await overviewOf(await jarOf(ownerA));
      return { o, a1: o.locations[0], a2: o.locations[1] };
    };

    it("switched off by the restaurant itself", async () => {
      await patchRestaurant(a2.id, { bookingPageActive: false });
      try {
        const s = await stateOf();
        expect(s.a1.booking).toEqual({ open: true });
        expect(s.a2.booking).toEqual({ open: false, reason: "restaurant_off" });
        expect(s.a2.locked).toBe(false);
      } finally {
        await patchRestaurant(a2.id, { bookingPageActive: true });
      }
    });

    it("locked by the platform", async () => {
      await patchRestaurant(a2.id, { status: "suspended" });
      try {
        const s = await stateOf();
        expect(s.a1).toMatchObject({ locked: false, booking: { open: true } });
        expect(s.a2).toMatchObject({ status: "suspended", locked: true, booking: { open: false, reason: "platform_lock" } });
      } finally {
        await patchRestaurant(a2.id, { status: "active" });
      }
    });

    it("over the restaurant limit of the plan", async () => {
      await patchOrg(orgA.id, { plan: "starter" });
      await patchRestaurant(a2.id, { overPlanLimit: true });
      try {
        const s = await stateOf();
        expect(s.a1.booking).toEqual({ open: true });
        expect(s.a2.booking).toEqual({ open: false, reason: "over_plan_limit" });
        expect(s.o.billing.restaurants).toEqual({ count: 2, limit: 1, overLimit: 1 });
        expect(s.o.billing.plan).toMatchObject({ id: "starter", name: "Starter", reservationQuota: 50 });
      } finally {
        await patchOrg(orgA.id, { plan: "pro" });
        await patchRestaurant(a2.id, { overPlanLimit: false });
      }
    });

    it("quota: open with pack credits and above the limit, closed for every location in the third month in a row", async () => {
      const lastMonth = previousBillingPeriod(billingPeriodFor());
      const before = [lastMonth, previousBillingPeriod(lastMonth)];
      try {
        await setUsage(orgA.id, { used: 200, packUsed: 3 });
        await patchOrg(orgA.id, { packCredits: 47 });
        let s = await stateOf();
        expect(s.o.billing.usage).toMatchObject({ phase: "pack", used: 200, planLeft: 0, packCredits: 47, packUsed: 3 });
        expect([s.a1.booking, s.a2.booking]).toEqual([{ open: true }, { open: true }]);

        await patchOrg(orgA.id, { packCredits: 0 });
        await setUsage(orgA.id, { used: 200, packUsed: 0, overage: 4 });
        s = await stateOf();
        expect(s.o.billing.usage).toMatchObject({ phase: "over", used: 204, monthsOver: 0 });
        expect([s.a1.booking, s.a2.booking]).toEqual([{ open: true }, { open: true }]);

        for (const month of before) await setUsage(orgA.id, { used: 200, overage: 1, quota: 200 }, month);
        s = await stateOf();
        expect(s.o.billing.usage).toMatchObject({ phase: "grace", graceLeft: 36, monthsOver: 2 });
        expect([s.a1.booking, s.a2.booking]).toEqual([{ open: true }, { open: true }]);

        await setUsage(orgA.id, { used: 200, overage: 40 });
        s = await stateOf();
        expect(s.o.billing.usage).toMatchObject({ phase: "stopped", graceLeft: 0 });
        expect(s.a1.booking).toEqual({ open: false, reason: "quota" });
        expect(s.a2.booking).toEqual({ open: false, reason: "quota" });
      } finally {
        await patchOrg(orgA.id, { packCredits: 0 });
        await setUsage(orgA.id, { used: 150, packUsed: 0, overage: 0 });
        for (const month of before) await setUsage(orgA.id, { used: 0, overage: 0 }, month);
      }
    });

    it("organisation paused", async () => {
      await patchOrg(orgA.id, {
        billingStatus: "paused",
        pausedAt: new Date(Date.now() - 2 * DAY),
        pausedReason: "payment_failed",
      });
      try {
        const s = await stateOf();
        expect(s.a1.booking).toEqual({ open: false, reason: "paused" });
        expect(s.a2.booking).toEqual({ open: false, reason: "paused" });
        expect(s.o.billing.status).toBe("paused");
        expect(s.o.billing.label).toBe("Pausiert");
        expect(s.o.billing.detail).toContain("Die Zahlung ist seit mehr als 14 Tagen offen.");
        expect(s.o.billing.detail).toContain("Ihre Teams können Reservierungen noch bis zum");
        expect(s.o.billing.usage.metered).toBe(false);
      } finally {
        await patchOrg(orgA.id, { billingStatus: "active", pausedAt: null, pausedReason: null });
      }
    });

    it("trial, failed payment, cancellation and exemption in plain words", async () => {
      try {
        await patchOrg(orgA.id, { billingStatus: "trialing", trialEndsAt: new Date(Date.now() + 5 * DAY) });
        let o = await overviewOf(await jarOf(ownerA));
        expect(o.billing.label).toMatch(/^Testphase bis \d{2}\.\d{2}\.\d{4}$/);
        expect(o.billing.usage).toMatchObject({ metered: false, phase: "unmetered" });
        expect(o.locations.every((l) => l.booking.open)).toBe(true);

        await patchOrg(orgA.id, { billingStatus: "past_due", trialEndsAt: null, pastDueSince: new Date(Date.now() - 3 * DAY) });
        o = await overviewOf(await jarOf(ownerA));
        expect(o.billing.label).toBe("Zahlung offen");
        expect(o.billing.detail).toMatch(/wird die Online-Buchung am \d{2}\.\d{2}\.\d{4} pausiert\.$/);
        expect(o.locations.every((l) => l.booking.open)).toBe(true);

        await patchOrg(orgA.id, { billingStatus: "active", pastDueSince: null, cancelAtPeriodEnd: true });
        o = await overviewOf(await jarOf(ownerA));
        expect(o.billing.label).toMatch(/^Gekündigt zum \d{2}\.\d{2}\.\d{4}$/);

        await patchOrg(orgA.id, { cancelAtPeriodEnd: false, pendingPlan: "starter", pendingPlanFrom: new Date(Date.now() + 6 * DAY) });
        o = await overviewOf(await jarOf(ownerA));
        expect(o.billing.pendingPlan).toMatchObject({ id: "starter", name: "Starter" });
        expect(o.billing.detail).toContain("Tarif Starter");

        await patchOrg(orgA.id, { pendingPlan: null, pendingPlanFrom: null, billingExempt: true });
        await setUsage(orgA.id, { used: 200, overage: 40 });
        o = await overviewOf(await jarOf(ownerA));
        expect(o.billing).toMatchObject({ exempt: true, label: "Freigestellt" });
        expect(o.billing.restaurants).toEqual({ count: 2, limit: null, overLimit: 0 });
        expect(o.locations.every((l) => l.booking.open)).toBe(true);
      } finally {
        await patchOrg(orgA.id, {
          billingStatus: "active",
          billingExempt: false,
          trialEndsAt: null,
          pastDueSince: null,
          cancelAtPeriodEnd: false,
          pendingPlan: null,
          pendingPlanFrom: null,
        });
        await setUsage(orgA.id, { used: 150, overage: 0 });
      }
    });
  });

  describe("small organisations", () => {
    it("one restaurant: one location, the plan's limit, the own team", async () => {
      const o = await overviewOf(await jarOf(ownerB));
      expect(o.locations).toHaveLength(1);
      expect(o.locations[0]).toMatchObject({
        id: b1.id,
        today: { reservations: 2, covers: 24 },
        openRequests: 1,
        booking: { open: true },
      });
      expect(o.billing.plan).toMatchObject({ id: "starter", reservationQuota: 50, restaurantLimit: 1 });
      expect(o.billing.usage).toMatchObject({ metered: true, used: 7, planLeft: 43 });
      expect(o.billing.restaurants).toEqual({ count: 1, limit: 1, overLimit: 0 });
      expect(o.staff!.map((m) => m.lastName)).toEqual(["Fremd", "Grenzgang", "Nurfremd"]);
    });

    it("no restaurant: empty lists, the plan, and the owner as the only person", async () => {
      const empty = await createOrg("Leere Organisation GmbH", {
        plan: "starter",
        billingStatus: "trialing",
        trialEndsAt: new Date(Date.now() + 9 * DAY),
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        stripeSubscriptionStatus: null,
        currentPeriodEnd: null,
      });
      const owner = await createUser({ role: "org_owner", orgId: empty.id, lastName: "Allein" });
      const o = await overviewOf(await jarOf(owner));
      expect(o.organisation).toEqual({ id: empty.id, name: "Leere Organisation GmbH" });
      expect(o.locations).toEqual([]);
      expect(o.billing.status).toBe("trialing");
      expect(o.billing.restaurants).toEqual({ count: 0, limit: 1, overLimit: 0 });
      expect(o.billing.usage).toMatchObject({ metered: false, used: 0, countedThisMonth: 0 });
      expect(o.staff).toHaveLength(1);
      expect(o.staff![0]).toMatchObject({ userId: owner.user.id, organisationWide: true, memberships: [] });
    });
  });
});

describe("the seed world against plain SQL", () => {
  const PASSWORD = "platzeo-local-staff";
  const today = todayStr();

  type Row = {
    id: string;
    slug: string;
    status: string;
    booking_page_active: boolean;
    reservations: number;
    covers: number;
    pending: number;
    cancelled: number;
    open_requests: number;
  };

  const sqlLocations = (orgName: string) => sql<Row[]>`
    select r.id, r.slug, r.status::text as status, r.booking_page_active,
      (select count(*)::int from reservations x where x.restaurant_id = r.id and x.date = ${today}
         and x.status not in ('cancelled', 'no_show')) as reservations,
      (select coalesce(sum(x.party_size), 0)::int from reservations x where x.restaurant_id = r.id and x.date = ${today}
         and x.status not in ('cancelled', 'no_show')) as covers,
      (select count(*)::int from reservations x where x.restaurant_id = r.id and x.date = ${today}
         and x.status = 'pending') as pending,
      (select count(*)::int from reservations x where x.restaurant_id = r.id and x.date = ${today}
         and x.status = 'cancelled') as cancelled,
      (select count(*)::int from reservations x where x.restaurant_id = r.id and x.date >= ${today}
         and x.status = 'pending') as open_requests
    from restaurants r join organisations o on o.id = r.org_id
    -- Archived restaurants are no locations: the overview lists them apart.
    where o.name = ${orgName} and r.status <> 'archived'
    order by r.created_at, r.id`;

  async function check(email: string, orgName: string) {
    const o = await overviewOf(await login(email, PASSWORD));
    const rows = await sqlLocations(orgName);
    expect(o.organisation.name).toBe(orgName);
    expect(o.locations.map((l) => l.slug)).toEqual(rows.map((r) => r.slug));
    for (const [i, row] of rows.entries()) {
      const l = o.locations[i];
      expect([l.slug, l.today.reservations, l.today.covers, l.today.byStatus.pending, l.today.byStatus.cancelled, l.openRequests]).toEqual(
        [row.slug, row.reservations, row.covers, row.pending, row.cancelled, row.open_requests],
      );
    }
    const [usage] = await sql<{ used: number; counted: number; members: number }[]>`
      select
        coalesce((select bp.used from billing_periods bp where bp.org_id = o.id and bp.period = ${billingPeriodFor()}), 0)::int as used,
        (select count(*)::int from reservation_usage u where u.org_id = o.id and u.period = ${billingPeriodFor()}
           and u.released_at is null) as counted,
        (select count(distinct ur.user_id)::int from user_restaurants ur join restaurants r on r.id = ur.restaurant_id
           where r.org_id = o.id) as members
      from organisations o where o.name = ${orgName}`;
    expect(o.billing.usage.used).toBe(usage.used);
    expect(o.billing.usage.countedThisMonth).toBe(usage.counted);
    expect(o.staff!.filter((m) => m.memberships.length > 0)).toHaveLength(usage.members);
    return { o, rows };
  }

  beforeAll(async () => {
    await resetDb({ seed: true });
    forgetLogins();
  }, 600_000);

  it("the group with three restaurants on Max", async () => {
    const { o } = await check("gruppe@wirtshausgruppe.test", "Wirtshausgruppe Rhein-Main GmbH");
    expect(o.locations.map((l) => l.slug)).toEqual(["alte-muehle", "weinstube-rebstock", "biergarten-am-see"]);
    expect(o.locations.map((l) => l.booking)).toEqual([
      { open: true },
      { open: true },
      { open: false, reason: "restaurant_off" },
    ]);
    expect(o.billing.plan).toMatchObject({ id: "kette", name: "Max", reservationQuota: null });
    expect(o.billing.usage).toMatchObject({ metered: false, phase: "unmetered" });
    expect(o.billing.restaurants).toEqual({ count: 3, limit: 3, overLimit: 0 });

    const kathrin = o.staff!.find((m) => m.email === "kathrin.berger@wirtshausgruppe.test")!;
    expect(kathrin.memberships.map((m) => m.roleLabel)).toEqual(["Inhaber", "Inhaber", "Inhaber"]);
    const jonas = o.staff!.find((m) => m.email === "jonas.weber@wirtshausgruppe.test")!;
    expect(jonas.memberships.map((m) => [o.locations.find((l) => l.id === m.restaurantId)!.slug, m.roleLabel])).toEqual([
      ["alte-muehle", "Empfang"],
      ["weinstube-rebstock", "Manager"],
    ]);
    expect(o.staff!.find((m) => m.email === "schichtleitung@alte-muehle.test")!.memberships[0]).toMatchObject({
      role: "custom",
      roleLabel: "Schichtleitung",
    });
    expect(o.staff!.find((m) => m.email === "neu.im.team@alte-muehle.test")!.pendingInvite).toBe(true);
    expect(o.staff![0]).toMatchObject({ email: "gruppe@wirtshausgruppe.test", organisationWide: true });
  });

  it("two restaurants on Pro, one locked by the platform", async () => {
    const { o } = await check("inhaber@hafenkueche.test", "Hafenküche Betriebs GmbH");
    expect(o.locations.map((l) => [l.slug, l.locked, l.booking])).toEqual([
      ["hafenkueche", false, { open: true }],
      ["grillhaus-feuerstelle", true, { open: false, reason: "platform_lock" }],
    ]);
    expect(o.billing.plan).toMatchObject({ id: "pro", reservationQuota: 200 });
    expect(o.billing.usage).toMatchObject({ metered: true, phase: "plan", quota: 200 });
    expect(o.billing.restaurants).toEqual({ count: 2, limit: 2, overLimit: 0 });
  });

  it("one restaurant, and nothing of the other organisations", async () => {
    const res = await request(PATH, { jar: await login("owner@nordlicht-gastro.test", PASSWORD) });
    const { o } = await check("owner@nordlicht-gastro.test", "Nordlicht Gastro GmbH");
    expect(o.locations.map((l) => l.slug)).toEqual(["green-fork"]);
    expect(o.staff!.map((m) => m.email).sort()).toEqual(
      ["host@green-fork.test", "owner@green-fork.test", "owner@nordlicht-gastro.test"],
    );
    for (const foreign of ["alte-muehle", "hafenkueche", "cafe-morgenrot", "wirtshausgruppe", "Wirtshausgruppe", "Hafenküche"]) {
      expect(res.body).not.toContain(foreign);
    }
  });

  it("a restaurant owner with three restaurants does not get the page's data", async () => {
    const res = await request(PATH, { jar: await login("kathrin.berger@wirtshausgruppe.test", PASSWORD) });
    expect(res.status).toBe(403);
  });
});
