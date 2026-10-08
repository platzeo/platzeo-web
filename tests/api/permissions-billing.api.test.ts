/**
 * Where the permission helper and the routes meet the billing module:
 * what a paused organisation may still do in the admin, the quota unit that
 * goes back when staff cancel, the loyalty add-on, the restaurant limit, the
 * platform's billing switches, and who may call the billing routes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { forgetLogins } from "../helpers/auth";
import { createOrg, dateIn, ledgerOf, orgRow, usageRow } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";
import {
  addMember,
  createFullRestaurant,
  enterRestaurant,
  pairDevice,
  sessionOf,
  type RestaurantRows,
} from "../helpers/roles";

const DAY = 86_400_000;
const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const send = (method: string, path: string, jar: CookieJar, body: unknown = {}) =>
  request(path, { method, jar, json: body });

async function member(restaurantId: string, role: Parameters<typeof addMember>[2], orgId?: string): Promise<TestUser> {
  const user = await createUser({ role: "viewer", orgId });
  await addMember(user.user.id, restaurantId, role);
  return user;
}

let platformAdmin: CookieJar;
let platformSupport: CookieJar;

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  platformAdmin = await sessionOf(await createUser({ role: "platform_admin" }));
  platformSupport = await sessionOf(await createUser({ role: "platform_support" }));
}, 120_000);

// ── Paused organisations (decision B8) ──────────────────────────────

describe("a paused organisation", () => {
  async function paused(daysAgo: number) {
    const org = await createOrg({
      billingStatus: "cancelled",
      pausedAt: new Date(Date.now() - daysAgo * DAY),
      pausedReason: "subscription_ended",
    });
    const rows = await createFullRestaurant(org.id, "pause");
    const owner = await member(rows.restaurant.id, "restaurant_owner", org.id);
    return { org, rows, jar: await sessionOf(owner), device: await pairDevice(owner.user.id, rows.restaurant.id) };
  }

  it("keeps the admin and the staff app: reading, and managing what is booked", async () => {
    const { rows, jar, device } = await paused(30);
    for (const credentials of [{ jar }, { bearer: device.token }]) {
      expect((await request("/api/admin/dashboard", credentials)).status).toBe(200);
      expect((await request(`/api/admin/reservations?date=${rows.reservation.date}`, credentials)).status).toBe(200);
      expect((await request("/api/admin/guests", credentials)).status).toBe(200);
      expect((await request("/api/billing/status", credentials)).status).toBe(200);
    }
    // What is booked can still be cancelled, confirmed and seated (B8). In
    // this order, because a party that sits at its table is not cancelled
    // any more: the reservation route only lets a seated reservation be
    // completed or put back to confirmed.
    const byDevice = (status: string) =>
      request(`/api/admin/reservations/${rows.reservation.id}`, {
        method: "PATCH",
        bearer: device.token,
        json: { status },
      });
    expect((await byDevice("cancelled")).status).toBe(200);
    const restore = await send("PATCH", `/api/admin/reservations/${rows.reservation.id}`, jar, { status: "confirmed" });
    expect(restore.status).toBe(200);
    const seat = await send("PATCH", `/api/admin/reservations/${rows.reservation.id}`, jar, { status: "seated" });
    expect(seat.status).toBe(200);
    const tooLate = await byDevice("cancelled");
    expect(tooLate.status).toBe(409);
    expect(json<{ code: string }>(tooLate).code).toBe("INVALID_STATUS_CHANGE");
    expect((await byDevice("completed")).status).toBe(200);
    // Settings stay editable, and billing can be opened (it then stops at
    // the missing Stripe key or customer, not at access control).
    expect((await send("PUT", "/api/admin/restaurant", jar, { description: "Pausiert" })).status).toBe(200);
    expect([401, 403]).not.toContain((await send("POST", "/api/billing/portal", jar)).status);
  });

  it("can still enter phone and walk-in reservations for seven days, then no more", async () => {
    const early = await paused(3);
    const stillOpen = await send("POST", "/api/admin/reservations", early.jar, {});
    expect(stillOpen.status).toBe(400); // let through to validation

    const late = await paused(8);
    for (const credentials of [{ jar: late.jar }, { bearer: late.device.token }]) {
      const res = await request("/api/admin/reservations", { method: "POST", ...credentials, json: {} });
      expect(res.status).toBe(403);
      expect(json<{ code: string }>(res).code).toBe("BILLING_PAUSED");
    }
    const count = await db
      .select()
      .from(schema.reservations)
      .where(eq(schema.reservations.restaurantId, late.rows.restaurant.id));
    expect(count).toHaveLength(2); // the two fixture rows, nothing new
  });
});

// ── Quota unit on cancel and restore (decision B4) ──────────────────

describe("a reservation that counted against the plan", () => {
  it("gives its unit back when staff cancel it and takes it again when they restore it", async () => {
    const org = await createOrg({ plan: "starter" });
    const rows = await createFullRestaurant(org.id, "quota");
    await db
      .update(schema.restaurants)
      .set({ minAdvanceHours: 0, maxAdvanceDays: 60, confirmationMode: "instant", requireEmailVerification: false, maxPartySize: 4 })
      .where(eq(schema.restaurants.id, rows.restaurant.id));
    const jar = await sessionOf(await member(rows.restaurant.id, "host", org.id));

    const email = uniqueEmail("guest");
    const booked = await request(`/api/booking/${rows.restaurant.slug}/reserve`, {
      json: { date: dateIn(5), time: "18:00", partySize: 2, firstName: "Greta", lastName: "Gast", email },
    });
    expect(booked.status, booked.body).toBe(201);
    const id = json<{ id: string }>(booked).id;
    await waitForMail({ to: email });
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });

    const usage = async () =>
      (await db.select().from(schema.reservationUsage).where(eq(schema.reservationUsage.reservationId, id)))[0];

    expect((await send("PATCH", `/api/admin/reservations/${id}`, jar, { status: "cancelled" })).status).toBe(200);
    expect(await usageRow(org.id)).toMatchObject({ used: 0 });
    expect((await usage()).releasedAt).toBeInstanceOf(Date);

    // Cancelling again changes nothing.
    await send("PATCH", `/api/admin/reservations/${id}`, jar, { status: "cancelled" });
    expect(await usageRow(org.id)).toMatchObject({ used: 0 });

    expect((await send("PATCH", `/api/admin/reservations/${id}`, jar, { status: "confirmed" })).status).toBe(200);
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });
    expect((await usage()).releasedAt).toBeNull();

    // Other changes leave the counter alone.
    await send("PATCH", `/api/admin/reservations/${id}`, jar, { notes: "Fensterplatz" });
    await send("PATCH", `/api/admin/reservations/${id}`, jar, { status: "seated" });
    expect(await usageRow(org.id)).toMatchObject({ used: 1 });
  });

  it("a staff-entered reservation is never counted, cancelled or not", async () => {
    const org = await createOrg({ plan: "starter" });
    const rows = await createFullRestaurant(org.id, "phone");
    const jar = await sessionOf(await member(rows.restaurant.id, "host", org.id));
    expect((await send("PATCH", `/api/admin/reservations/${rows.reservation.id}`, jar, { status: "cancelled" })).status).toBe(200);
    expect((await send("PATCH", `/api/admin/reservations/${rows.reservation.id}`, jar, { status: "confirmed" })).status).toBe(200);
    expect((await usageRow(org.id))?.used ?? 0).toBe(0);
  });
});

// ── Loyalty add-on (decision B13) ───────────────────────────────────

describe("the loyalty add-on", () => {
  async function house(overrides: Parameters<typeof createOrg>[0]) {
    const org = await createOrg(overrides);
    const rows = await createFullRestaurant(org.id, "treue");
    const owner = await member(rows.restaurant.id, "restaurant_owner", org.id);
    return { rows, jar: await sessionOf(owner), device: await pairDevice(owner.user.id, rows.restaurant.id) };
  }
  const blocked = (res: TestResponse) => res.status === 403 && json<{ code?: string }>(res).code === "LOYALTY_ADDON_REQUIRED";

  function writes(rows: RestaurantRows) {
    return [
      ["POST", `/api/admin/loyalty/cards/${rows.card.id}/adjust`, { delta: 1, type: "earn" }],
      ["POST", `/api/admin/loyalty/cards/${rows.card.id}/adjust`, { delta: 1, type: "adjust" }],
      ["POST", "/api/admin/loyalty/cards", { email: uniqueEmail("card"), firstName: "Karl", lastName: "Karte", sendEmail: false }],
      ["PUT", "/api/admin/loyalty/program", { stampsRequired: 8 }],
      ["POST", "/api/admin/loyalty/rewards", { title: "Dessert" }],
    ] as const;
  }

  it("without the add-on nothing new is earned or issued, from the admin or a device", async () => {
    const { rows, jar, device } = await house({ addonLoyalty: false });
    for (const [method, path, body] of writes(rows)) {
      expect(blocked(await send(method, path, jar, body)), `${method} ${path}`).toBe(true);
    }
    const stamp = await request(`/api/admin/loyalty/cards/${rows.card.id}/adjust`, {
      method: "POST",
      bearer: device.token,
      json: { delta: 1, type: "earn" },
    });
    expect(blocked(stamp)).toBe(true);
    const redeem = await send("POST", `/api/admin/loyalty/cards/${rows.card.id}/redeem`, jar, { rewardId: rows.reward.id });
    expect(blocked(redeem)).toBe(true);

    // Cards stay visible, can be scanned and blocked, the card mail can go out again.
    expect((await request("/api/admin/loyalty/cards", { jar })).status).toBe(200);
    expect((await request(`/api/admin/loyalty/cards/${rows.card.id}`, { jar })).status).toBe(200);
    expect(blocked(await send("POST", "/api/admin/loyalty/scan", jar, { qrToken: rows.card.qrToken }))).toBe(false);
    expect(blocked(await send("PATCH", `/api/admin/loyalty/cards/${rows.card.id}`, jar, { adminNotes: "gesehen" }))).toBe(false);
    expect(blocked(await send("POST", `/api/admin/loyalty/cards/${rows.card.id}/resend-email`, jar))).toBe(false);

    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, rows.card.id));
    expect(card.stampCount).toBe(rows.card.stampCount);
  });

  it("for 90 days after it ended, rewards can still be redeemed but nothing is earned", async () => {
    const { rows, jar } = await house({ addonLoyalty: false, addonLoyaltyEndedAt: new Date(Date.now() - 10 * DAY) });
    const redeem = await send("POST", `/api/admin/loyalty/cards/${rows.card.id}/redeem`, jar, { rewardId: rows.reward.id });
    expect(blocked(redeem), redeem.body).toBe(false);
    expect(redeem.status).not.toBe(401);
    expect(blocked(await send("POST", `/api/admin/loyalty/cards/${rows.card.id}/adjust`, jar, { delta: 1, type: "earn" }))).toBe(true);
  });

  it("with the add-on, during the trial and for exempt organisations everything works", async () => {
    for (const overrides of [
      { addonLoyalty: true },
      { billingStatus: "trialing" as const, trialEndsAt: new Date(Date.now() + 5 * DAY) },
      { billingExempt: true },
    ]) {
      const { rows, jar } = await house(overrides);
      const stamp = await send("POST", `/api/admin/loyalty/cards/${rows.card.id}/adjust`, jar, { delta: 1, type: "earn" });
      expect(stamp.status, JSON.stringify(overrides) + stamp.body).toBe(200);
    }
  });
});

// ── Restaurant limit (decision B12) and organisations (B1) ──────────

describe("creating restaurants in the platform", () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    name: "Neues Haus",
    slug: uniqueSlug("neu"),
    city: "Mainz",
    ...extra,
  });

  it("respects the plan's restaurant limit, also for a platform admin", async () => {
    const org = await createOrg({ plan: "starter" }); // one restaurant
    await createFullRestaurant(org.id, "erstes");
    const res = await send("POST", "/api/platform/restaurants", platformAdmin, body({ orgId: org.id }));
    expect(res.status).toBe(409);
    expect(json<{ code: string; error: string }>(res).code).toBe("RESTAURANT_LIMIT_REACHED");
    expect(json<{ error: string }>(res).error).toMatch(/Tarif/);
    const rows = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
    expect(rows).toHaveLength(1);

    // Moving an existing restaurant into the full organisation is the same thing.
    const elsewhere = await createFullRestaurant((await createOrg({ plan: "pro" })).id, "umzug");
    const move = await send("PUT", `/api/platform/restaurants/${elsewhere.restaurant.id}`, platformAdmin, { orgId: org.id });
    expect(move.status).toBe(409);
    expect(json<{ code: string }>(move).code).toBe("RESTAURANT_LIMIT_REACHED");
    // And a restaurant cannot be left without an organisation.
    expect((await send("PUT", `/api/platform/restaurants/${elsewhere.restaurant.id}`, platformAdmin, { orgId: null })).status).toBe(400);
  });

  it("has no limit for a billing-exempt organisation", async () => {
    const org = await createOrg({ plan: "starter", billingExempt: true });
    await createFullRestaurant(org.id, "erstes");
    const res = await send("POST", "/api/platform/restaurants", platformAdmin, body({ orgId: org.id }));
    expect(res.status, res.body).toBe(201);
  });

  it("gives a restaurant without an organisation its own, on the trial, and invites the owner", async () => {
    const ownerEmail = uniqueEmail("inhaberin");
    const res = await send(
      "POST",
      "/api/platform/restaurants",
      platformAdmin,
      body({ ownerEmail, ownerFirstName: "Ida", ownerLastName: "Inhaberin" }),
    );
    expect(res.status, res.body).toBe(201);
    const created = json<{ id: string; orgId: string; owner: { userId: string; created: boolean; emailSent: boolean } }>(res);
    expect(created.orgId).toBeTruthy();
    const org = await orgRow(created.orgId);
    expect(org.billingStatus).toBe("trialing");
    expect(org.billingEmail).toBe(ownerEmail);
    expect(org.trialEndsAt!.getTime()).toBeGreaterThan(Date.now() + 12 * DAY);

    expect(created.owner).toMatchObject({ created: true, emailSent: true });
    const [membership] = await db
      .select()
      .from(schema.userRestaurants)
      .where(and(eq(schema.userRestaurants.userId, created.owner.userId), eq(schema.userRestaurants.restaurantId, created.id)));
    expect(membership.role).toBe("restaurant_owner");
    const mail = await waitForMail({ to: ownerEmail });
    expect(mail.links.some((l) => l.includes("/invite?token="))).toBe(true);

    // An address that already has an account is attached, not invited again.
    const second = await send("POST", "/api/platform/restaurants", platformAdmin, body({ ownerEmail }));
    expect(second.status, second.body).toBe(201);
    expect(json<{ owner: { userId: string; created: boolean; emailSent: boolean } }>(second).owner).toMatchObject({
      userId: created.owner.userId,
      created: false,
      emailSent: false,
    });
  });

  it("refuses a restaurant that would have no organisation, a reserved name or an unknown organisation", async () => {
    expect((await send("POST", "/api/platform/restaurants", platformAdmin, body())).status).toBe(400);
    expect((await send("POST", "/api/platform/restaurants", platformAdmin, body({ slug: "admin", ownerEmail: uniqueEmail("x") }))).status).toBe(400);
    expect(
      (await send("POST", "/api/platform/restaurants", platformAdmin, body({ orgId: "00000000-0000-4000-8000-000000000000" }))).status,
    ).toBe(400);
  });
});

// ── Platform switches ───────────────────────────────────────────────

describe("the platform's billing switches", () => {
  const path = (orgId: string) => `/api/platform/organisations/${orgId}/billing`;

  it("an organisation nobody has is a 404, whatever the body says (S2AC-1)", async () => {
    const nobody = path("00000000-0000-4000-8000-000000000000");
    for (const body of [{ billingExempt: true }, {}, { exempt: true }, { exempt: "ja" }]) {
      const res = await send("PATCH", nobody, platformAdmin, body);
      expect(res.status, JSON.stringify(body)).toBe(404);
      expect(json<{ error: string }>(res).error).toBe("Organisation nicht gefunden");
    }
    expect((await send("PATCH", path("keine-id"), platformAdmin, { exempt: true })).status).toBe(404);
    // On an organisation that exists, a body without a change stays a 400.
    const org = await createOrg({});
    expect((await send("PATCH", path(org.id), platformAdmin, { billingExempt: true })).status).toBe(400);
  });

  it("exempts an organisation and ends the exemption with a fresh trial", async () => {
    const org = await createOrg({ billingStatus: "cancelled", pausedAt: new Date(Date.now() - 20 * DAY), pausedReason: "subscription_ended" });
    const on = await send("PATCH", path(org.id), platformAdmin, { exempt: true });
    expect(on.status, on.body).toBe(200);
    expect(json<{ exempt: boolean }>(on).exempt).toBe(true);
    expect((await orgRow(org.id)).billingExempt).toBe(true);

    const off = await send("PATCH", path(org.id), platformAdmin, { exempt: false });
    expect(off.status).toBe(200);
    const row = await orgRow(org.id);
    expect(row.billingExempt).toBe(false);
    expect(row.billingStatus).toBe("trialing");
    expect(row.trialEndsAt!.getTime()).toBeGreaterThan(Date.now() + 12 * DAY);
  });

  it("keeps a trial end the platform extended when the exemption ends (S2PA-2)", async () => {
    const org = await createOrg({ billingStatus: "trialing", trialEndsAt: new Date(Date.now() + 10 * DAY) });
    expect((await send("PATCH", path(org.id), platformAdmin, { exempt: true })).status).toBe(200);
    const until = new Date(Date.now() + 50 * DAY).toISOString();
    expect((await send("PATCH", path(org.id), platformAdmin, { trialEndsAt: until })).status).toBe(200);
    const off = await send("PATCH", path(org.id), platformAdmin, { exempt: false });
    expect(off.status, off.body).toBe(200);
    let row = await orgRow(org.id);
    expect(row).toMatchObject({ billingExempt: false, billingStatus: "trialing" });
    expect(row.trialEndsAt!.toISOString()).toBe(until);

    // While exempt the date has no effect and may be removed; ending the
    // exemption then starts the usual 14 days.
    expect((await send("PATCH", path(org.id), platformAdmin, { exempt: true })).status).toBe(200);
    const removed = await send("PATCH", path(org.id), platformAdmin, { trialEndsAt: null });
    expect(removed.status, removed.body).toBe(200);
    expect((await orgRow(org.id)).trialEndsAt).toBeNull();
    // Not together with the end of the exemption: the trial would have no end.
    expect((await send("PATCH", path(org.id), platformAdmin, { exempt: false, trialEndsAt: null })).status).toBe(400);
    expect((await orgRow(org.id)).billingExempt).toBe(true);
    expect((await send("PATCH", path(org.id), platformAdmin, { exempt: false })).status).toBe(200);
    row = await orgRow(org.id);
    expect(row.trialEndsAt!.getTime()).toBeGreaterThan(Date.now() + 12 * DAY);
    expect(row.trialEndsAt!.getTime()).toBeLessThan(Date.now() + 16 * DAY);
    // A running trial still needs its end.
    expect((await send("PATCH", path(org.id), platformAdmin, { trialEndsAt: null })).status).toBe(400);
  });

  it("extends a trial, also one that already ran out", async () => {
    const org = await createOrg({
      billingStatus: "paused",
      pausedAt: new Date(Date.now() - 2 * DAY),
      pausedReason: "trial_expired",
      trialEndsAt: new Date(Date.now() - 2 * DAY),
    });
    const until = new Date(Date.now() + 9 * DAY).toISOString();
    const res = await send("PATCH", path(org.id), platformAdmin, { trialEndsAt: until });
    expect(res.status, res.body).toBe(200);
    const row = await orgRow(org.id);
    expect(row.billingStatus).toBe("trialing");
    expect(row.trialEndsAt!.toISOString()).toBe(until);
    expect((await send("PATCH", path(org.id), platformAdmin, { trialEndsAt: new Date(Date.now() - DAY).toISOString() })).status).toBe(400);
  });

  it("changes the pack-credit balance through the ledger, with a reason and the admin's name", async () => {
    const org = await createOrg({ packCredits: 0 });
    const add = await send("PATCH", path(org.id), platformAdmin, { credits: { delta: 25, note: "Kulanz nach Störung" } });
    expect(add.status, add.body).toBe(200);
    expect(json<{ packCredits: number }>(add).packCredits).toBe(25);
    // A removal never goes below zero.
    await send("PATCH", path(org.id), platformAdmin, { credits: { delta: -40, note: "Korrektur" } });
    expect((await orgRow(org.id)).packCredits).toBe(0);
    const ledger = await ledgerOf(org.id);
    expect(ledger.map((l) => l.delta).sort((a, b) => a - b)).toEqual([-25, 25]);
    expect(ledger.every((l) => l.reason === "admin" && l.createdBy)).toBe(true);
    // With nothing left, a removal is refused and writes no row (S2PA-1: the
    // owner read "-0" in the ledger).
    const empty = await send("PATCH", path(org.id), platformAdmin, { credits: { delta: -5, note: "unter null" } });
    expect(empty.status, empty.body).toBe(409);
    expect(json<{ code: string; error: string }>(empty)).toMatchObject({ code: "CREDITS_ALREADY_ZERO" });
    expect(await ledgerOf(org.id)).toHaveLength(2);

    expect((await send("PATCH", path(org.id), platformAdmin, { credits: { delta: 5 } })).status).toBe(400);
    expect((await send("PATCH", path(org.id), platformAdmin, { credits: { delta: 0, note: "nichts" } })).status).toBe(400);
    expect((await send("PATCH", path(org.id), platformAdmin, {})).status).toBe(400);

    const view = await request(path(org.id), { jar: platformAdmin });
    expect(view.status).toBe(200);
    expect(json<{ ledger: unknown[] }>(view).ledger).toHaveLength(2);
  });

  it("replays only failed Stripe events", async () => {
    const org = await createOrg();
    const replay = (eventId: unknown) => send("POST", `${path(org.id)}/replay`, platformAdmin, { eventId });
    expect((await replay("evt_gibt_es_nicht")).status).toBe(404);
    await db.insert(schema.stripeEvents).values({ id: "evt_schon_verarbeitet", type: "invoice.paid", status: "processed" });
    expect((await replay("evt_schon_verarbeitet")).status).toBe(409);
    expect((await replay("nicht-evt")).status).toBe(400);
    expect((await replay(undefined)).status).toBe(400);
  });

  it("is for platform admins: support may look, everybody else gets nothing", async () => {
    const org = await createOrg({ packCredits: 3 });
    const rows = await createFullRestaurant(org.id, "switch");
    const owner = await sessionOf(await member(rows.restaurant.id, "restaurant_owner", org.id));
    const orgOwner = await sessionOf(await createUser({ role: "org_owner", orgId: org.id }));

    expect((await request(path(org.id), { jar: platformSupport })).status).toBe(200);
    for (const jar of [platformSupport, owner, orgOwner]) {
      expect((await send("PATCH", path(org.id), jar, { exempt: true })).status).toBe(403);
      expect((await send("PATCH", path(org.id), jar, { credits: { delta: 100, note: "selbst bedient" } })).status).toBe(403);
      expect((await send("POST", `${path(org.id)}/replay`, jar, { eventId: "evt_x" })).status).toBe(403);
    }
    for (const jar of [owner, orgOwner]) {
      expect((await request(path(org.id), { jar })).status).toBe(403);
    }
    const row = await orgRow(org.id);
    expect(row.billingExempt).toBe(false);
    expect(row.packCredits).toBe(3);

    const unknown = "00000000-0000-4000-8000-000000000000";
    expect((await request(path(unknown), { jar: platformAdmin })).status).toBe(404);
    expect((await send("PATCH", path(unknown), platformAdmin, { exempt: true })).status).toBe(404);
    expect((await send("PATCH", path(unknown), platformAdmin, { credits: { delta: 1, note: "wohin" } })).status).toBe(404);
  });
});

// ── Who may call the billing routes (B14, R6) ───────────────────────

describe("the billing routes", () => {
  let rows: RestaurantRows;
  let orgId: string;

  beforeAll(async () => {
    const org = await createOrg({ plan: "pro" });
    orgId = org.id;
    rows = await createFullRestaurant(org.id, "abo");
  });

  const manageCalls = ["portal", "checkout", "cancel", "reactivate", "pack", "addon", "sync", "plan", "plan/preview"];

  it("owners and organisation owners manage, everybody else is refused", async () => {
    const owner = await sessionOf(await member(rows.restaurant.id, "restaurant_owner", orgId));
    const orgOwner = await sessionOf(await createUser({ role: "org_owner", orgId }));
    expect(await enterRestaurant(orgOwner, rows.restaurant.id)).toBe(200);
    for (const jar of [owner, orgOwner]) {
      for (const call of manageCalls) {
        const res = await send("POST", `/api/billing/${call}`, jar);
        expect([401, 403], `${call}: ${res.status}`).not.toContain(res.status);
      }
    }

    const refused: CookieJar[] = [];
    for (const role of ["manager", "host", "service", "accountant", "viewer"] as const) {
      refused.push(await sessionOf(await member(rows.restaurant.id, role, orgId)));
    }
    await enterRestaurant(platformAdmin, rows.restaurant.id);
    await enterRestaurant(platformSupport, rows.restaurant.id);
    refused.push(platformAdmin, platformSupport);
    for (const jar of refused) {
      for (const call of manageCalls) {
        expect((await send("POST", `/api/billing/${call}`, jar)).status, call).toBe(403);
      }
    }
    await send("POST", "/api/platform/impersonate/clear", platformAdmin);
    await send("POST", "/api/platform/impersonate/clear", platformSupport);

    const ownerUser = await member(rows.restaurant.id, "restaurant_owner", orgId);
    const device = await pairDevice(ownerUser.user.id, rows.restaurant.id);
    for (const call of manageCalls) {
      expect((await request(`/api/billing/${call}`, { method: "POST", bearer: device.token, json: {} })).status, call).toBe(403);
    }
  });

  it("a custom role with billing.manage manages billing; one without does not", async () => {
    const [kasse] = await db
      .insert(schema.customRoles)
      .values({ restaurantId: rows.restaurant.id, name: "Kasse", permissions: ["settings.read", "billing.read", "billing.manage"] })
      .returning();
    const person = await createUser({ role: "viewer", orgId });
    await addMember(person.user.id, rows.restaurant.id, "viewer", { customRoleId: kasse.id });
    const jar = await sessionOf(person);
    expect([401, 403]).not.toContain((await send("POST", "/api/billing/portal", jar)).status);
    expect((await request("/api/admin/reservations?date=2026-01-01", { jar })).status).toBe(403);
  });

  it("the status shows amounts to billing.read and a summary to everybody else", async () => {
    const full = ["restaurant_owner", "accountant"] as const;
    const summaryOnly = ["manager", "host", "service", "viewer"] as const;
    for (const role of full) {
      const res = await request("/api/billing/status", { jar: await sessionOf(await member(rows.restaurant.id, role, orgId)) });
      expect(res.status, role).toBe(200);
      const body = json<Record<string, unknown>>(res);
      expect(body, role).toHaveProperty("organisation");
      expect(body, role).toHaveProperty("plan");
      expect(body.canManage, role).toBe(role === "restaurant_owner");
    }
    for (const role of summaryOnly) {
      const person = await member(rows.restaurant.id, role, orgId);
      for (const credentials of [{ jar: await sessionOf(person) }, { bearer: (await pairDevice(person.user.id, rows.restaurant.id)).token }]) {
        const res = await request("/api/billing/status", credentials);
        expect(res.status, role).toBe(200);
        const body = json<Record<string, unknown>>(res);
        expect(body, role).not.toHaveProperty("organisation");
        expect(body, role).not.toHaveProperty("subscription");
        expect(body, role).toHaveProperty("bookingPaused");
        expect(body.canManage, role).toBe(false);
        expect(res.body).not.toContain("cus_fixture_");
        expect(res.body).not.toContain("sub_fixture_");
      }
    }
  });

  it("a locked restaurant cannot reach billing either; platform staff can look", async () => {
    const org = await createOrg();
    const [locked] = await db
      .insert(schema.restaurants)
      .values({ orgId: org.id, slug: uniqueSlug("zu"), name: "Zu", status: "suspended" })
      .returning();
    const jar = await sessionOf(await member(locked.id, "restaurant_owner", org.id));
    for (const [method, path] of [["GET", "/api/billing/status"], ["POST", "/api/billing/portal"]] as const) {
      const res = await request(path, { method, jar, ...(method === "POST" ? { json: {} } : {}) });
      expect(res.status, path).toBe(403);
      expect(json<{ code: string }>(res).code).toBe("TENANT_LOCKED");
    }
    await enterRestaurant(platformAdmin, locked.id);
    expect((await request("/api/billing/status", { jar: platformAdmin })).status).toBe(200);
    await send("POST", "/api/platform/impersonate/clear", platformAdmin);
  });
});
