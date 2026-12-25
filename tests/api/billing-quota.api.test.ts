/**
 * The reservation quota and the booking gate, through the real HTTP routes
 * of the test server: counting at and above the limit, pack credits, the stop,
 * release on cancel, parallel bookings, and what a guest sees while booking
 * is closed.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import {
  billing,
  createMember,
  createOrg,
  createOrgRestaurant,
  createTrialOrg,
  dateIn,
  grantCredits,
  ledgerOf,
  orgRow,
  setMonthsOver,
  setUsage,
  usageRow,
  type Organisation,
  mailText,
} from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { request, tenantRequest } from "../helpers/http";
import { clearInbox, mailLink, mailsTo, toTestUrl, waitForMail } from "../helpers/mailpit";

const CRON_SECRET = "test-only-cron-secret";
const DAY_MS = 86_400_000;

let day = 2;
/** A booking no other booking of this file collides with. */
function booking(overrides: Record<string, unknown> = {}) {
  day += 1;
  return {
    date: dateIn(2 + (day % 50)),
    time: ["12:00", "14:00", "16:00", "18:00", "20:00"][Math.floor(day / 50) % 5],
    partySize: 2,
    firstName: "Greta",
    lastName: "Gast",
    email: uniqueEmail("guest"),
    ...overrides,
  };
}

function reserve(slug: string, body: Record<string, unknown> = booking()) {
  return request(`/api/booking/${slug}/reserve`, { json: body });
}

async function usageOf(reservationId: string) {
  const [row] = await db
    .select()
    .from(schema.reservationUsage)
    .where(eq(schema.reservationUsage.reservationId, reservationId));
  return row ?? null;
}

async function reservationCount(restaurantId: string): Promise<number> {
  return (
    await db.select({ id: schema.reservations.id }).from(schema.reservations).where(eq(schema.reservations.restaurantId, restaurantId))
  ).length;
}

async function subjects(to: string): Promise<string[]> {
  return (await mailsTo(to)).map((m) => m.subject);
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

describe("counting online reservations", () => {
  it("counts reservation 49 and 50 against the plan, then uses pack credits (51)", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setUsage(org.id, { used: 48 });
    await grantCredits(org.id, 2);

    const r49 = await reserve(restaurant.slug);
    const r50 = await reserve(restaurant.slug);
    expect([r49.status, r50.status]).toEqual([201, 201]);
    expect((await usageOf(r49.json<{ id: string }>().id))?.bucket).toBe("plan");
    expect((await usageOf(r50.json<{ id: string }>().id))?.bucket).toBe("plan");
    expect(await usageRow(org.id)).toMatchObject({ used: 50, packUsed: 0, overage: 0 });

    const r51 = await reserve(restaurant.slug);
    expect(r51.status).toBe(201);
    expect((await usageOf(r51.json<{ id: string }>().id))?.bucket).toBe("pack");
    expect(await usageRow(org.id)).toMatchObject({ used: 50, packUsed: 1, overage: 0 });
    expect((await orgRow(org.id)).packCredits).toBe(1);
    const ledger = await ledgerOf(org.id);
    expect(ledger.at(-1)).toMatchObject({ delta: -1, reason: "consume", balanceAfter: 1, reservationId: r51.json<{ id: string }>().id });
  });

  it("takes every reservation above the limit in the second month in a row, also 20 at the same moment", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setMonthsOver(org.id, 1);
    await setUsage(org.id, { used: 49 });

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => reserve(restaurant.slug, booking({ date: dateIn(3 + i), time: "18:00" }))),
    );
    expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
    expect(await usageRow(org.id)).toMatchObject({ used: 50, packUsed: 0, overage: 19, quota: 50 });
    expect(await reservationCount(restaurant.id)).toBe(20);

    const mail = await waitForMail({ to: org.billingEmail, subject: "Ihr Monatskontingent für" });
    expect(mailText(mail)).toContain("Ihre Gäste können trotzdem weiter online reservieren");
    expect(mailText(mail)).toContain("schließt die Online-Reservierung im");
    expect(mailText(mail)).toContain("Der Tarif Pro mit 200 Online-Reservierungen kostet 28 €");
    expect((await subjects(org.billingEmail)).filter((s) => s.startsWith("Ihr Monatskontingent"))).toHaveLength(1);
  });

  it("remembers the quota of a finished month and the pack credits it ended with", async () => {
    const org = await createOrg({ plan: "starter" });
    await setUsage(org.id, { used: 50, overage: 5, quota: 50 });
    const [y, m] = billing.time.billingPeriodFor().split("-").map(Number);
    const next = billing.time.billingPeriodFor(new Date(Date.UTC(y, m, 15)));
    const thisMonth = async () => (await billing.quota.loadUsage(org.id, next)).before?.[0];
    expect(await thisMonth()).toEqual({ quota: 50, counted: 55, credits: 0 });
    await grantCredits(org.id, 50);
    expect(await thisMonth()).toEqual({ quota: 50, counted: 55, credits: 50 });
  });

  it("lets 10 more through in the third month in a row, then closes online booking", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setMonthsOver(org.id, 2);
    await setUsage(org.id, { used: 50 });

    for (let i = 0; i < 10; i++) {
      const res = await reserve(restaurant.slug);
      expect(res.status, `reservation ${i + 1} above the quota`).toBe(201);
      expect((await usageOf(res.json<{ id: string }>().id))?.bucket).toBe("overage");
    }
    expect(await usageRow(org.id)).toMatchObject({ used: 50, overage: 10 });
    const before = await reservationCount(restaurant.id);

    const refused = await reserve(restaurant.slug);
    expect(refused.status).toBe(403);
    expect(refused.json()).toEqual({
      error: "Online-Reservierungen sind derzeit nicht möglich",
      code: "BOOKING_DISABLED",
    });
    // Nothing was written for the refused booking.
    expect(await reservationCount(restaurant.id)).toBe(before);
    expect(await usageRow(org.id)).toMatchObject({ used: 50, overage: 10 });

    // The owners were told at each step, once.
    await waitForMail({ to: org.billingEmail, subject: "Online-Reservierung geschlossen bis" });
    const got = await subjects(org.billingEmail);
    expect(got.filter((s) => s.startsWith("Ihr Monatskontingent"))).toHaveLength(1);
    expect(got.filter((s) => s.startsWith("Online-Reservierung geschlossen bis"))).toHaveLength(1);

    // A pack opens booking again at once.
    await grantCredits(org.id, 50);
    expect((await reserve(restaurant.slug)).status).toBe(201);
  });

  it("lets exactly the remaining allowance through when 20 guests book at the same moment", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setMonthsOver(org.id, 2);
    await setUsage(org.id, { used: 49 });

    // Different dates: the per-date booking lock does not serialise these.
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        reserve(restaurant.slug, booking({ date: dateIn(3 + i), time: "18:00" })),
      ),
    );
    const created = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 403);
    // One unit of the plan plus ten of grace.
    expect(created).toHaveLength(11);
    expect(refused).toHaveLength(9);
    for (const r of refused) expect(r.json()).toMatchObject({ code: "BOOKING_DISABLED" });

    const counter = await usageRow(org.id);
    expect(counter).toMatchObject({ used: 50, packUsed: 0, overage: 10 });
    const rows = await db.select().from(schema.reservationUsage).where(eq(schema.reservationUsage.orgId, org.id));
    expect(rows.filter((r) => r.bucket === "plan")).toHaveLength(1);
    expect(rows.filter((r) => r.bucket === "overage")).toHaveLength(10);
    // No reservation without a usage row, none of the refused ones left behind.
    expect(await reservationCount(restaurant.id)).toBe(11);
  });

  it("never spends the same pack credit twice under parallel bookings", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setMonthsOver(org.id, 2);
    await setUsage(org.id, { used: 50, overage: 10 });
    await grantCredits(org.id, 3);

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => reserve(restaurant.slug, booking({ date: dateIn(3 + i), time: "12:00" }))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect((await orgRow(org.id)).packCredits).toBe(0);
    const ledger = await ledgerOf(org.id);
    expect(ledger.filter((l) => l.reason === "consume").map((l) => l.balanceAfter).sort()).toEqual([0, 1, 2]);
    expect(await billing.credits.findLedgerMismatches()).toEqual([]);
  });

  it("warns at 80 % and at 100 %, once each", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    await setUsage(org.id, { used: 39 });

    await reserve(restaurant.slug); // 40 of 50
    const warn = await waitForMail({ to: org.billingEmail, subject: "80 % Ihrer Online-Reservierungen" });
    expect(warn.to).toContain(owner.email);
    expect(mailText(warn)).toContain("40 von 50");
    await reserve(restaurant.slug); // 41: no second mail
    await setUsage(org.id, { used: 49 });
    await reserve(restaurant.slug); // 50
    await waitForMail({ to: org.billingEmail, subject: "Ihr Monatskontingent für" });
    const got = await subjects(org.billingEmail);
    expect(got.filter((s) => s.startsWith("80 %"))).toHaveLength(1);
    expect(got.filter((s) => s.startsWith("Ihr Monatskontingent"))).toHaveLength(1);
  });

  it("pools the quota across the restaurants of one organisation", async () => {
    const org = await createOrg({ plan: "pro" });
    const a = await createOrgRestaurant(org.id);
    const b = await createOrgRestaurant(org.id);
    await reserve(a.restaurant.slug);
    await reserve(b.restaurant.slug);
    await reserve(b.restaurant.slug);
    expect(await usageRow(org.id)).toMatchObject({ used: 3 });
  });

  it("does not meter the trial, Max or exempt organisations", async () => {
    const cases: [string, Organisation, string][] = [
      ["trial", await createTrialOrg(new Date(Date.now() + 5 * DAY_MS)), "trial"],
      ["max", await createOrg({ plan: "kette" }), "unlimited"],
      ["exempt", await createOrg({ billingExempt: true, billingStatus: "trialing", trialEndsAt: new Date(0) }), "exempt"],
    ];
    for (const [name, org, bucket] of cases) {
      const { restaurant } = await createOrgRestaurant(org.id);
      await setUsage(org.id, { used: 500, overage: 500 });
      const res = await reserve(restaurant.slug);
      expect(res.status, name).toBe(201);
      expect((await usageOf(res.json<{ id: string }>().id))?.bucket, name).toBe(bucket);
      expect(await usageRow(org.id), name).toMatchObject({ used: 500, overage: 500 });
    }
  });

  it("counts by creation time in the Berlin calendar month", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const guest = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Mona", lastName: "Monat", email: uniqueEmail("guest") })
      .returning();
    const make = async (now: Date) => {
      const [reservation] = await db
        .insert(schema.reservations)
        .values({ restaurantId: restaurant.id, guestId: guest[0].id, date: "2031-01-15", time: "18:00", partySize: 2, source: "online" })
        .returning();
      return billing.db.transaction((tx) =>
        billing.quota.consumeReservationQuota(tx, { restaurantId: restaurant.id, reservationId: reservation.id, now }),
      );
    };
    // 31.10.2030 23:59:59 Berlin (winter time, UTC+1) and one second later.
    const last = await make(new Date("2030-10-31T22:59:59Z"));
    const first = await make(new Date("2030-10-31T23:00:00Z"));
    expect(last).toMatchObject({ bucket: "plan", period: "2030-10-01" });
    expect(first).toMatchObject({ bucket: "plan", period: "2030-11-01" });
    expect(await usageRow(org.id, "2030-10-01")).toMatchObject({ used: 1 });
    expect(await usageRow(org.id, "2030-11-01")).toMatchObject({ used: 1 });
    // A full October does not carry into November.
    await setUsage(org.id, { used: 50, overage: 10 }, "2030-10-01");
    expect((await make(new Date("2030-11-01T08:00:00Z"))).bucket).toBe("plan");
  });
});

describe("giving the unit back", () => {
  async function bookAndGetManageToken(slug: string) {
    const body = booking();
    const res = await reserve(slug, body);
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email as string });
    const token = new URL(toTestUrl(mailLink(mail, "/manage?token="))).searchParams.get("token")!;
    return { id: res.json<{ id: string }>().id, token };
  }
  const cancel = (slug: string, token: string) =>
    tenantRequest(slug, `/api/booking/${slug}/manage`, { json: { token, action: "cancel" } });

  it("credits the plan when a guest cancels before the start, once", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setUsage(org.id, { used: 10 });
    const { id, token } = await bookAndGetManageToken(restaurant.slug);
    expect(await usageRow(org.id)).toMatchObject({ used: 11 });

    expect((await cancel(restaurant.slug, token)).status).toBe(200);
    expect(await usageRow(org.id)).toMatchObject({ used: 10 });
    expect((await usageOf(id))?.releasedAt).toBeInstanceOf(Date);

    const again = await cancel(restaurant.slug, token);
    expect(again.status).toBe(400);
    expect(await usageRow(org.id)).toMatchObject({ used: 10 });
  });

  it("returns a pack credit to the balance with a ledger row", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setUsage(org.id, { used: 50 });
    await grantCredits(org.id, 1);
    const { id, token } = await bookAndGetManageToken(restaurant.slug);
    expect((await orgRow(org.id)).packCredits).toBe(0);

    await cancel(restaurant.slug, token);
    expect((await orgRow(org.id)).packCredits).toBe(1);
    expect(await usageRow(org.id)).toMatchObject({ used: 50, packUsed: 0 });
    const ledger = await ledgerOf(org.id);
    expect(ledger.map((l) => [l.reason, l.delta, l.balanceAfter])).toEqual([
      ["purchase", 1, 1],
      ["consume", -1, 0],
      ["release", 1, 1],
    ]);
    expect(ledger.at(-1)?.reservationId).toBe(id);
  });

  it("gives a unit above the quota back as well, which reopens booking", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setMonthsOver(org.id, 2);
    await setUsage(org.id, { used: 50, overage: 9 });
    const { token } = await bookAndGetManageToken(restaurant.slug);
    expect((await reserve(restaurant.slug)).status).toBe(403);
    await cancel(restaurant.slug, token);
    expect(await usageRow(org.id)).toMatchObject({ overage: 9 });
    expect((await reserve(restaurant.slug)).status).toBe(201);
  });

  it("keeps the unit for a no-show or a cancellation after the start", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const res = await reserve(restaurant.slug);
    const { id, date, time } = res.json<{ id: string; date: string; time: string }>();
    const afterStart = new Date(new Date(`${date}T${time.slice(0, 5)}:00Z`).getTime() + 3 * 3600_000);
    const released = await billing.db.transaction((tx) =>
      billing.quota.releaseReservationQuota(tx, id, { now: afterStart }),
    );
    expect(released).toBe(false);
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });
    // Before the start it does go back.
    expect(await billing.db.transaction((tx) => billing.quota.releaseReservationQuota(tx, id))).toBe(true);
    expect(await usageRow(org.id)).toMatchObject({ used: 0 });
    // And staff restoring the reservation counts it again.
    expect(await billing.db.transaction((tx) => billing.quota.restoreReservationQuota(tx, id))).toBe(true);
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });
  });

  it("releases the unit of a reservation whose e-mail verification expired (reminder cron)", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id, { requireEmailVerification: true });
    const res = await reserve(restaurant.slug);
    expect(res.status).toBe(201);
    const id = res.json<{ id: string }>().id;
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });
    await db
      .update(schema.bookingVerifications)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.bookingVerifications.reservationId, id));

    const cron = await request("/api/cron/reminders", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(cron.status).toBe(200);
    const [reservation] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
    expect(reservation.status).toBe("cancelled");
    expect(await usageRow(org.id)).toMatchObject({ used: 0 });
  });
});

describe("what a guest sees while online booking is closed", () => {
  // Words that would tell a guest why. None may appear anywhere.
  const REASONS = /trial|testphase|abonnement|subscription|kontingent|quota|paus|suspend|gesperrt|payment|zahlung|plan_limit|billing|archiv/i;

  async function closedCases(): Promise<[string, string, { extrasClosed: boolean }][]> {
    const trialExpired = await createTrialOrg(new Date(Date.now() - 3600_000));
    const cancelled = await createOrg({ billingStatus: "cancelled", pausedAt: new Date(), pausedReason: "subscription_ended" });
    const overdue = await createOrg({ billingStatus: "past_due", pastDueSince: new Date(Date.now() - 15 * DAY_MS) });
    const quota = await createOrg({ plan: "starter" });
    await setMonthsOver(quota.id, 2);
    await setUsage(quota.id, { used: 50, overage: 10 });
    const limited = await createOrg({ plan: "starter" });
    const locked = await createOrg({ plan: "pro" });
    return [
      ["trial ended an hour ago", (await createOrgRestaurant(trialExpired.id)).restaurant.slug, { extrasClosed: true }],
      ["subscription ended", (await createOrgRestaurant(cancelled.id)).restaurant.slug, { extrasClosed: true }],
      ["payment 15 days overdue", (await createOrgRestaurant(overdue.id)).restaurant.slug, { extrasClosed: true }],
      ["quota used up in the third month in a row", (await createOrgRestaurant(quota.id)).restaurant.slug, { extrasClosed: false }],
      ["over the plan's restaurant limit", (await createOrgRestaurant(limited.id, { overPlanLimit: true })).restaurant.slug, { extrasClosed: true }],
      ["locked by the platform", (await createOrgRestaurant(locked.id, { status: "suspended" })).restaurant.slug, { extrasClosed: true }],
      ["archived by its organisation", (await createOrgRestaurant(locked.id, { status: "archived" })).restaurant.slug, { extrasClosed: true }],
    ];
  }

  it("shows the panel with the phone number on page and embed, in German and English", async () => {
    for (const [name, slug] of await closedCases()) {
      const page = await tenantRequest(slug, "/");
      expect(page.status, name).toBe(200);
      expect(page.body, name).toContain("Buchung derzeit nicht verfügbar");
      expect(page.body, name).toContain("Telefonisch erreichbar:");
      expect(page.body, name).toContain("+49 30 1234567");

      const embed = await tenantRequest(slug, "/embed");
      expect(embed.body, name).toContain("Buchung derzeit nicht verfügbar");
      expect(embed.body, name).toContain("+49 30 1234567");

      const english = await tenantRequest(slug, "/embed?lang=en");
      expect(english.body, name).toContain("Booking currently unavailable");
      expect(english.body, name).toContain("Reach us by phone:");
      expect(english.body, name).toContain("+49 30 1234567");
    }
  });

  it("answers every booking endpoint with the closed state and never with the reason", async () => {
    for (const [name, slug, { extrasClosed }] of await closedCases()) {
      const info = await request(`/api/booking/${slug}`);
      const payload = info.json<Record<string, unknown>>();
      expect(payload, name).toMatchObject({ bookingOpen: false, bookingPageActive: false, deactivationMessage: null });
      expect(payload.extrasBookingOpen, name).toBe(!extrasClosed);
      expect(Object.keys(payload), name).not.toEqual(expect.arrayContaining(["status"]));
      expect(Object.keys(payload).some((k) => /status|plan|trial|billing|overPlanLimit/i.test(k)), name).toBe(false);

      const [y, m] = dateIn(5).split("-").map(Number);
      const availability = await request(`/api/booking/${slug}/availability?year=${y}&month=${m}&partySize=2`);
      expect(availability.status, name).toBe(200);
      expect(availability.json(), name).toEqual({
        availableDays: [],
        bookingOpen: false,
        message: "Online-Reservierungen sind derzeit nicht möglich",
        code: "BOOKING_DISABLED",
      });
      const slots = await request(`/api/booking/${slug}/slots?date=${dateIn(5)}&partySize=2`);
      expect(slots.json(), name).toMatchObject({ slots: [], bookingOpen: false, code: "BOOKING_DISABLED" });

      const refused = await reserve(slug);
      expect(refused.status, name).toBe(403);
      expect(refused.json(), name).toEqual({
        error: "Online-Reservierungen sind derzeit nicht möglich",
        code: "BOOKING_DISABLED",
      });

      for (const res of [info, availability, slots, refused]) {
        expect(res.body.replace(/"bookingPageActive"|"extrasBookingOpen"/g, ""), name).not.toMatch(REASONS);
      }
    }
  });

  it("closes event signups and resource bookings in every pause state, but not for a used-up quota", async () => {
    for (const [name, slug, { extrasClosed }] of await closedCases()) {
      const [restaurant] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, slug));
      await db.insert(schema.events).values({
        restaurantId: restaurant.id,
        title: "Weinabend",
        slug: "weinabend",
        startsAt: new Date(Date.now() + 10 * DAY_MS),
        endsAt: new Date(Date.now() + 10 * DAY_MS + 3 * 3600_000),
        published: true,
        signupEnabled: true,
      });
      const signupBody = { firstName: "Eva", lastName: "Event", email: uniqueEmail("event"), partySize: 2 };

      const list = await request(`/api/booking/${slug}/events`);
      const events = list.json<{ events: { signupOpen: boolean }[]; bookingOpen: boolean }>();
      // The event stays visible; only signing up closes.
      expect(events.events, name).toHaveLength(1);
      expect(events.events[0].signupOpen, name).toBe(!extrasClosed);
      expect(events.bookingOpen, name).toBe(!extrasClosed);

      const signup = await request(`/api/booking/${slug}/events/weinabend/signup`, { json: signupBody });
      const resources = await request(`/api/booking/${slug}/resources`);
      const book = await request(`/api/booking/${slug}/resources/book`, { json: {} });
      if (extrasClosed) {
        expect(signup.status, name).toBe(403);
        expect(signup.json(), name).toMatchObject({ code: "BOOKING_DISABLED" });
        expect(resources.json(), name).toEqual({ categories: [], resources: [], bookingOpen: false });
        expect(book.status, name).toBe(403);
        expect(book.json(), name).toMatchObject({ code: "BOOKING_DISABLED" });
        expect(signup.body + book.body, name).not.toMatch(REASONS);
      } else {
        expect(signup.status, name).toBeLessThan(300);
        expect(resources.json(), name).toMatchObject({ bookingOpen: true });
        // Past the gate: refused for its empty body, not for billing.
        expect(book.status, name).toBe(400);
      }
    }
  });

  it("keeps booking open in every state that is in service", async () => {
    const cases: [string, Organisation][] = [
      ["trial running", await createTrialOrg(new Date(Date.now() + 60_000))],
      ["active", await createOrg()],
      ["payment 13 days overdue", await createOrg({ billingStatus: "past_due", pastDueSince: new Date(Date.now() - 13 * DAY_MS) })],
      ["subscription cancelled to the period end", await createOrg({ cancelAtPeriodEnd: true, currentPeriodEnd: new Date(Date.now() + 5 * DAY_MS) })],
      ["exempt with a trial date long gone", await createOrg({ billingExempt: true, billingStatus: "trialing", trialEndsAt: new Date(0) })],
    ];
    for (const [name, org] of cases) {
      const { restaurant } = await createOrgRestaurant(org.id);
      const info = await request(`/api/booking/${restaurant.slug}`);
      expect(info.json(), name).toMatchObject({ bookingOpen: true, extrasBookingOpen: true, bookingPageActive: true });
      const page = await tenantRequest(restaurant.slug, "/");
      expect(page.body, name).not.toContain("Buchung derzeit nicht verfügbar");
      expect((await reserve(restaurant.slug)).status, name).toBe(201);
    }
  });

  it("shows the restaurant's own message only for its own switch", async () => {
    const org = await createOrg();
    const own = await createOrgRestaurant(org.id, { bookingPageActive: false, deactivationMessage: "Betriebsferien bis 15. November" });
    const info = await request(`/api/booking/${own.restaurant.slug}`);
    expect(info.json()).toMatchObject({ bookingOpen: false, deactivationMessage: "Betriebsferien bis 15. November" });
    expect((await tenantRequest(own.restaurant.slug, "/")).body).toContain("Betriebsferien bis 15. November");

    // Closed for billing: a stale message of the restaurant would mislead.
    const paused = await createOrg({ billingStatus: "cancelled", pausedAt: new Date() });
    const other = await createOrgRestaurant(paused.id, { deactivationMessage: "Betriebsferien bis 15. November" });
    expect((await request(`/api/booking/${other.restaurant.slug}`)).json()).toMatchObject({ bookingOpen: false, deactivationMessage: null });
    expect((await tenantRequest(other.restaurant.slug, "/")).body).not.toContain("Betriebsferien");
  });

  it("keeps existing reservations manageable for the guest while paused", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const body = booking();
    expect((await reserve(restaurant.slug, body)).status).toBe(201);
    const mail = await waitForMail({ to: body.email as string });
    const token = new URL(toTestUrl(mailLink(mail, "/manage?token="))).searchParams.get("token")!;

    await db
      .update(schema.organisations)
      .set({ billingStatus: "cancelled", pausedAt: new Date(), stripeSubscriptionStatus: "canceled" })
      .where(eq(schema.organisations.id, org.id));

    const details = await tenantRequest(restaurant.slug, `/api/booking/${restaurant.slug}/manage?token=${encodeURIComponent(token)}`);
    expect(details.status).toBe(200);
    const cancelled = await tenantRequest(restaurant.slug, `/api/booking/${restaurant.slug}/manage`, { json: { token, action: "cancel" } });
    expect(cancelled.status).toBe(200);
  });
});

describe("billing routes", () => {
  const MANAGE_ROUTES = ["checkout", "pack", "plan", "plan/preview", "addon", "cancel", "reactivate", "portal", "sync"];

  it("lets only owners manage billing; managers and hosts get 403 everywhere", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    for (const role of ["manager", "host"] as const) {
      const member = await createMember(restaurant.id, role);
      const jar = await login(member.email, member.password);
      for (const route of MANAGE_ROUTES) {
        const res = await request(`/api/billing/${route}`, { jar, json: { plan: "pro", quantity: 1, addon: "loyalty", enabled: true } });
        expect(res.status, `${role} ${route}`).toBe(403);
      }
      const put = await request("/api/billing/plan", { jar, method: "PUT", json: { keepRestaurantIds: [] } });
      expect(put.status, role).toBe(403);

      // They do get what the admin banner needs, without amounts or Stripe data.
      const status = await request("/api/billing/status", { jar });
      expect(status.status, role).toBe(200);
      const summary = status.json<Record<string, unknown>>();
      expect(summary, role).toMatchObject({ status: "active", bookingPaused: false, canManage: false });
      for (const key of ["plan", "credits", "subscription", "organisation", "catalogue"]) {
        expect(summary, `${role} ${key}`).not.toHaveProperty(key);
      }
    }
    for (const route of MANAGE_ROUTES) {
      expect((await request(`/api/billing/${route}`, { json: {} })).status, `anonymous ${route}`).toBe(401);
    }
    expect((await request("/api/billing/status")).status).toBe(401);
  });

  it("gives the owner the full overview", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setUsage(org.id, { used: 37 });
    await grantCredits(org.id, 50);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    const jar = await login(owner.email, owner.password);
    const res = await request("/api/billing/status", { jar });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({
      status: "active",
      canManage: true,
      plan: { id: "starter", name: "Starter", priceCents: 800, reservationQuota: 50, restaurantLimit: 1 },
      usage: { metered: true, phase: "plan", used: 37, quota: 50, planLeft: 13, packCredits: 50, monthsOver: 0 },
      credits: { balance: 50 },
      subscription: { exists: true, cancelAtPeriodEnd: false },
      restaurants: [{ id: restaurant.id, overPlanLimit: false }],
      paymentsAvailable: false,
    });
    // No Stripe ids leave the server.
    expect(res.body).not.toContain(org.stripeCustomerId!);
    expect(res.body).not.toContain(org.stripeSubscriptionId!);
  });

  it("refuses a second subscription instead of starting another checkout", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    const jar = await login(owner.email, owner.password);
    const res = await request("/api/billing/checkout", { jar, json: { plan: "pro" } });
    expect(res.status).toBe(409);
    expect(res.json()).toMatchObject({ code: "subscription_exists" });
  });

  it("answers bad input with 400 and a missing Stripe key with 503, never a bare 500", async () => {
    const org = await createTrialOrg(new Date(Date.now() - DAY_MS));
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    // The trial is over: billing must still be reachable.
    const jar = await login(owner.email, owner.password);

    for (const body of ["null", "[]", '"pro"', '{"plan":"constructor"}', '{"plan":"__proto__"}', "{nope"]) {
      const res = await request("/api/billing/checkout", { jar, method: "POST", body, headers: { "content-type": "application/json" } });
      expect(res.status, body).toBe(400);
      expect(res.json(), body).toMatchObject({ code: "invalid_plan" });
    }
    const valid = await request("/api/billing/checkout", { jar, json: { plan: "pro", loyalty: true } });
    expect(valid.status).toBe(503);
    expect(valid.json()).toMatchObject({ code: "stripe_not_configured" });

    expect((await request("/api/billing/pack", { jar, json: { quantity: 11 } })).status).toBe(400);
    expect((await request("/api/billing/pack", { jar, json: { quantity: 1 } })).json()).toMatchObject({ code: "no_subscription" });
    expect((await request("/api/billing/plan", { jar, json: { plan: "pro" } })).json()).toMatchObject({ code: "no_subscription" });
    expect((await request("/api/billing/portal", { jar, json: {} })).json()).toMatchObject({ code: "no_customer" });
    expect((await request("/api/billing/reactivate", { jar, json: {} })).json()).toEqual({ reactivated: false, needsCheckout: true });
    const status = await request("/api/billing/status", { jar });
    expect(status.json()).toMatchObject({ status: "paused", bookingPaused: true, pausedReason: "trial_expired", access: { level: "paused", staffCreate: true } });
  });

  it("tells an exempt organisation that no subscription is needed", async () => {
    const org = await createOrg({ billingExempt: true, billingStatus: "trialing", trialEndsAt: null });
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    const jar = await login(owner.email, owner.password);
    const res = await request("/api/billing/checkout", { jar, json: { plan: "starter" } });
    expect(res.status).toBe(409);
    expect(res.json()).toMatchObject({ code: "billing_exempt" });
  });
});

describe("webhook and cron endpoints of the server", () => {
  // The test server runs with an empty STRIPE_WEBHOOK_SECRET, the state in
  // which the SDK would accept a signature made with an empty key.
  it("answers 503 to every webhook call while no secret is configured", async () => {
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    const payload = JSON.stringify({
      id: "evt_forged",
      object: "event",
      type: "customer.subscription.created",
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "sub_forged", object: "subscription", status: "active", metadata: { orgId: org.id }, items: { data: [] } } },
    });
    const { createHmac } = await import("node:crypto");
    const t = Math.floor(Date.now() / 1000);
    const forged = `t=${t},v1=${createHmac("sha256", "").update(`${t}.${payload}`).digest("hex")}`;
    const attempts: Record<string, string>[] = [{}, { "stripe-signature": forged }, { "stripe-signature": "t=1,v1=00" }];
    for (const headers of attempts) {
      const res = await request("/api/billing/webhook", { method: "POST", body: payload, headers: { "content-type": "application/json", ...headers } });
      expect(res.status).toBe(503);
    }
    expect(await db.select().from(schema.stripeEvents).where(eq(schema.stripeEvents.id, "evt_forged"))).toEqual([]);
    expect((await orgRow(org.id)).billingStatus).toBe("trialing");
  });

  it("runs the billing cron only with the cron secret", async () => {
    expect((await request("/api/cron/billing")).status).toBe(401);
    expect((await request("/api/cron/billing", { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    expect((await request(`/api/cron/billing?token=${CRON_SECRET}`)).status).toBe(401);
    const ok = await request("/api/cron/billing", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(ok.status).toBe(200);
    expect(ok.json()).toMatchObject({ job: "hourly" });
    const nightly = await request("/api/cron/billing?job=nightly", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(nightly.json()).toMatchObject({ job: "nightly", reconciled: null, ledgerMismatches: [] });
    expect((await request("/api/cron/billing?job=nope", { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status).toBe(400);
  });
});

describe("restaurant limit", () => {
  it("refuses another restaurant when the plan is full, also when two requests race", async () => {
    const org = await createOrg({ plan: "pro" });
    await createOrgRestaurant(org.id);
    const insert = (name: string) =>
      billing.db.transaction(async (tx) => {
        await billing.gate.assertRestaurantLimit(tx, org.id);
        await tx.insert(schema.restaurants).values({ orgId: org.id, name, slug: `limit-${name}-${Date.now().toString(36)}` });
      });

    // One slot left on Pro: of two concurrent inserts exactly one gets it.
    const results = await Promise.allSettled([insert("a"), insert("b")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(billing.gate.RestaurantLimitError);
    expect(rejected.reason.message).toContain("Pro");
    await expect(insert("c")).rejects.toMatchObject({ code: "RESTAURANT_LIMIT_REACHED", limit: 2 });

    const rows = await db.select().from(schema.restaurants).where(and(eq(schema.restaurants.orgId, org.id)));
    expect(rows).toHaveLength(2);
  });

  it("has no limit for exempt organisations and one restaurant on Starter and in the trial", async () => {
    const exempt = await createOrg({ billingExempt: true, plan: "starter" });
    await createOrgRestaurant(exempt.id);
    await expect(billing.db.transaction((tx) => billing.gate.assertRestaurantLimit(tx, exempt.id))).resolves.toBeUndefined();

    for (const org of [await createOrg({ plan: "starter" }), await createTrialOrg(new Date(Date.now() + DAY_MS))]) {
      await expect(billing.db.transaction((tx) => billing.gate.assertRestaurantLimit(tx, org.id))).resolves.toBeUndefined();
      await createOrgRestaurant(org.id);
      await expect(billing.db.transaction((tx) => billing.gate.assertRestaurantLimit(tx, org.id))).rejects.toBeInstanceOf(
        billing.gate.RestaurantLimitError,
      );
    }
  });
});

describe("loyalty add-on gating", () => {
  it("answers write routes with 403 without the add-on and lets redeeming through for 90 days", async () => {
    const withAddon = await createOrg({ addonLoyalty: true });
    const without = await createOrg({ addonLoyalty: false, addonLoyaltyEndedAt: new Date(Date.now() - 10 * DAY_MS) });
    const longGone = await createOrg({ addonLoyalty: false, addonLoyaltyEndedAt: new Date(Date.now() - 91 * DAY_MS) });
    const trial = await createTrialOrg(new Date(Date.now() + DAY_MS));
    const id = async (org: Organisation) => (await createOrgRestaurant(org.id)).restaurant.id;

    const check = billing.gate.loyaltyBlockedResponse;
    expect(await check(await id(withAddon), "write")).toBeNull();
    expect(await check(await id(trial), "write")).toBeNull();

    const frozen = await id(without);
    const blocked = await check(frozen, "write");
    expect(blocked?.status).toBe(403);
    expect(await blocked?.json()).toMatchObject({ code: "LOYALTY_ADDON_REQUIRED" });
    expect(await check(frozen, "redeem")).toBeNull();

    const gone = await id(longGone);
    expect((await check(gone, "redeem"))?.status).toBe(403);
    expect((await check(gone, "write"))?.status).toBe(403);
  });
});

describe("staff entries while paused", () => {
  it("allows them for 7 days after the pause and refuses them afterwards", async () => {
    const recent = await createOrg({ billingStatus: "paused", pausedReason: "trial_expired", pausedAt: new Date(Date.now() - 6 * DAY_MS) });
    const old = await createOrg({ billingStatus: "paused", pausedReason: "trial_expired", pausedAt: new Date(Date.now() - 8 * DAY_MS) });
    const full = await createOrg({ plan: "starter" });
    await setMonthsOver(full.id, 2);
    await setUsage(full.id, { used: 50, overage: 10 });

    const check = billing.gate.staffCreateBlockedResponse;
    expect(await check((await createOrgRestaurant(recent.id)).restaurant.id)).toBeNull();
    // A used-up quota never blocks staff.
    expect(await check((await createOrgRestaurant(full.id)).restaurant.id)).toBeNull();
    const blocked = await check((await createOrgRestaurant(old.id)).restaurant.id);
    expect(blocked?.status).toBe(403);
    expect(await blocked?.json()).toMatchObject({ code: "BILLING_PAUSED" });
  });
});
