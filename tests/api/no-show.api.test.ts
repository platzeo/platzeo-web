/**
 * No-show protection as staff and owners work with it: who may do what, what
 * becomes of the money when somebody cancels too late or a no-show was a
 * mistake, the mails to the owner, and the page "Zahlungen".
 *
 * Stripe is the stand-in of tests/helpers/fake-stripe-connect.ts.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createBookableRestaurant, createUser } from "../helpers/fixtures";
import {
  VISIT_DATE, attempts, book, payingRestaurant, payment, payments, refunds, reservation, until,
  type Booking, type Json, type PayingRestaurant,
} from "../helpers/guest-payments";
import { request, type CookieJar } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

const { markNoShows } = await import("@/lib/no-shows");

const MINUTE = 60_000;
const DAY = 86_400_000;

let stripe: FakeConnect;
let cards: PayingRestaurant;
let deposits: PayingRestaurant;
/** Every booking has a time of its own: 11:00 to 18:00 on one day after the other. */
let slot = 0;
const TIMES = () => {
  const n = slot++;
  return { date: addDaysStr(VISIT_DATE, Math.floor(n / 8)), time: `${11 + (n % 8)}:00` };
};

const deliver = (event: ReturnType<FakeConnect["event"]>) => payments.webhook.handleConnectWebhook(stripe.signed(event));
async function paid(booking: Booking): Promise<Booking> {
  const intent = stripe.guestPays(booking.intent);
  expect((await deliver(stripe.event(`${intent.object}.succeeded`, intent))).status).toBe(200);
  return booking;
}
const patch = (jar: CookieJar, id: string, json: Json) => request(`/api/admin/reservations/${id}`, { method: "PATCH", jar, json });
const detail = async (jar: CookieJar, id: string) => (await request(`/api/admin/reservations/${id}/payment`, { jar })).json<Json>().payment;

/** The visit has begun two hours ago. The tables of other tests are not asked. */
async function visitBegan(booking: Booking) {
  const began = new Date(Date.now() - 120 * MINUTE);
  await db
    .update(schema.reservations)
    .set({ date: dateStrInTz(began), time: timeStrInTz(began), tableId: null, combinedTableIds: [] })
    .where(eq(schema.reservations.id, booking.id));
}
async function deadlinePassed(booking: Booking) {
  const [row] = await db.select().from(schema.paymentTerms).where(eq(schema.paymentTerms.paymentId, booking.paymentId));
  await db
    .update(schema.paymentTerms)
    .set({ terms: { ...row.terms, deadline: new Date(Date.now() - MINUTE).toISOString() } })
    .where(eq(schema.paymentTerms.paymentId, booking.paymentId));
}
async function member(home: PayingRestaurant, role: "manager" | "host" | "accountant" | "restaurant_owner") {
  const user = await createUser({ role, restaurantId: home.restaurant.id });
  return { jar: await login(user.email, user.password), email: user.email };
}
const collect = (jar: CookieJar, booking: Booking, amount: number, collected = 0) =>
  request(`/api/admin/payments/${booking.paymentId}/collect`, { method: "POST", jar, json: { amount, collected } });

beforeAll(async () => {
  await resetDb();
  stripe = await startFakeConnect();
  [cards, deposits] = [await payingRestaurant(stripe, "card"), await payingRestaurant(stripe, "deposit")];
});
afterAll(() => stripe?.close());

describe("the setting", () => {
  it("needs a Stripe account that works, and then the form asks for it", async () => {
    const { restaurant } = await createBookableRestaurant({});
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const jar = await login(owner.email, owner.password);
    const put = (who: CookieJar, json: Json) => request("/api/admin/restaurant", { method: "PUT", jar: who, json });
    expect((await request("/api/admin/restaurant", { jar })).json<Json>().guestPayments).toBe("none");
    expect((await put(jar, { guaranteeMode: "card" })).json<Json>().code).toBe("GUARANTEE_NEEDS_ACCOUNT");

    const home = await payingRestaurant(stripe, "card", { guaranteeMode: "off" });
    const manager = await member(home, "manager");
    const saved = await put(manager.jar, { guaranteeMode: "deposit", guaranteeCentsPerPerson: 1250, guaranteeFromPartySize: 4, guaranteeDeadlineHours: 48 });
    expect(saved.json<Json>()).toMatchObject({ guestPayments: "ready", guaranteeMode: "deposit" });
    const page = (await request(`/api/booking/${home.restaurant.slug}`)).json<Json>();
    expect(page.guarantee).toEqual({ kind: "deposit", fromPartySize: 4, centsPerPerson: 1250 });
    expect((await put(manager.jar, { guaranteeCentsPerPerson: 50 })).status).toBe(400);
  });
});

describe("a cancellation after the deadline by staff", () => {
  it("gives the deposit back unless they keep it, and the guest reads which", async () => {
    const [back, kept] = [await paid(await book(deposits, TIMES())), await paid(await book(deposits, TIMES()))];
    const host = await member(deposits, "host");
    for (const booking of [back, kept]) {
      await deadlinePassed(booking);
      expect(await detail(host.jar, booking.id)).toMatchObject({ state: "deposit", late: true });
      expect((await patch(host.jar, booking.id, { status: "cancelled", ...(booking === kept ? { keepPayment: true } : {}) })).status).toBe(200);
    }
    expect(await payment(back.paymentId)).toMatchObject({ refunded: 4000 });
    expect(await payment(kept.paymentId)).toMatchObject({ status: "paid", refunded: 0 });
    expect(await detail(host.jar, kept.id)).toMatchObject({ state: "kept", stateAmount: 4000 });
    expect((await waitForMail({ to: back.email, subject: "storniert" })).text.replace(/\u00a0/g, " ")).toContain("Sie erhalten 40 € zurück");
    expect((await waitForMail({ to: kept.email, subject: "storniert" })).text.replace(/\u00a0/g, " ")).toContain("Die Anzahlung von 40 € wird nicht erstattet.");
  });

  it("removes the card unless they keep it for a fee", async () => {
    const [gone, kept] = [await paid(await book(cards, TIMES())), await paid(await book(cards, TIMES()))];
    for (const booking of [gone, kept]) {
      await deadlinePassed(booking);
      await patch(cards.owner, booking.id, { status: "cancelled", ...(booking === kept ? { keepPayment: true } : {}) });
    }
    expect((await payment(gone.paymentId)).status).toBe("released");
    expect(await detail(cards.owner, kept.id)).toMatchObject({ state: "card", cancelled: { late: true }, collect: { most: 4000 } });
  });
});

describe("who may do what", () => {
  it("everybody at the door sees the card and marks the no-show and the deposit, only owner and manager move money", async () => {
    const [missed, deposit] = [await paid(await book(cards, TIMES())), await paid(await book(deposits, TIMES()))];
    await visitBegan(missed);
    const host = await member(cards, "host");
    expect((await patch(host.jar, missed.id, { status: "no_show" })).status).toBe(200);
    const list = (await request(`/api/admin/reservations?date=${(await reservation(missed.id)).date}`, { jar: host.jar })).json<Json[]>();
    expect(list.find((r) => r.id === missed.id)!.payment).toMatchObject({ kind: "card", state: "card", amount: 4000 });
    expect((await collect(host.jar, missed, 4000)).status).toBe(403);
    expect((await collect((await member(cards, "manager")).jar, missed, 4000)).json<Json>().paid).toBe(4000);
    expect((await patch(host.jar, missed.id, { status: "confirmed", refundFee: true })).status).toBe(403);

    const other = await member(deposits, "host");
    const mark = (jar: CookieJar, deducted: boolean) =>
      request(`/api/admin/reservations/${deposit.id}/payment`, { method: "POST", jar, json: { deducted } });
    expect((await mark(other.jar, true)).json<Json>().payment).toMatchObject({ state: "deposit", deducted: true });
    // Another restaurant's reservation is not there.
    expect((await mark(host.jar, false)).status).toBe(404);
  });

  it("a host who cancels leaves a collected fee where it is", async () => {
    const booking = await paid(await book(cards, TIMES()));
    await visitBegan(booking);
    await patch(cards.owner, booking.id, { status: "no_show" });
    await collect(cards.owner, booking, 4000);
    const host = await member(cards, "host");
    await patch(host.jar, booking.id, { status: "confirmed" });
    expect((await patch(host.jar, booking.id, { status: "cancelled" })).status).toBe(200);
    expect(await payment(booking.paymentId)).toMatchObject({ paid: 4000, refunded: 0 });
  });

  it("a platform admin manages the managers of a restaurant and does not touch its money", async () => {
    const admin = await createUser({ role: "platform_admin" });
    const jar = await login(admin.email, admin.password);
    expect((await request("/api/platform/impersonate", { method: "POST", jar, json: { restaurantId: cards.restaurant.id } })).status).toBe(200);
    const invite = await request("/api/admin/team", {
      method: "POST", jar, json: { firstName: "Neue", lastName: "Leitung", email: uniqueEmail("leitung"), role: "manager" },
    });
    expect(invite.status, invite.body).toBe(201);

    const booking = await paid(await book(cards, TIMES()));
    await visitBegan(booking);
    await patch(cards.owner, booking.id, { status: "no_show" });
    const refused = await collect(jar, booking, 4000);
    expect([refused.status, refused.json<Json>().code]).toEqual([403, "NOT_FOR_PLATFORM"]);
  });

  it("the page is for the owner and the accountant", async () => {
    const statuses = await Promise.all(
      (["restaurant_owner", "accountant", "manager", "host"] as const).map(async (role) =>
        (await request("/api/admin/payments", { jar: (await member(cards, role)).jar })).status),
    );
    expect(statuses).toEqual([200, 200, 403, 403]);
  });
});

describe("a no-show Platzeo marked by itself", () => {
  it("charges nothing, and the fee can be collected as if staff had marked it", async () => {
    const home = await payingRestaurant(stripe, "card", { autoNoShowMinutes: 30, autoNoShowSince: new Date(Date.now() - DAY) });
    const booking = await paid(await book(home));
    await visitBegan(booking);
    await db.update(schema.reservations).set({ updatedAt: new Date(Date.now() - DAY) }).where(eq(schema.reservations.id, booking.id));
    await markNoShows();
    await payments.work.workOnPayments();
    expect((await reservation(booking.id)).status).toBe("no_show");
    expect((await attempts(booking.paymentId)).map((a) => a.purpose)).toEqual(["setup"]);
    expect(await detail(home.owner, booking.id)).toMatchObject({ state: "card", collect: { most: 4000 } });
    expect((await collect(home.owner, booking, 4000)).json<Json>().paid).toBe(4000);
  });
});

describe("a no-show that was a mistake", () => {
  it("gives the fee back in the same step, and a later one can be charged again", async () => {
    const booking = await paid(await book(cards, TIMES()));
    await visitBegan(booking);
    await patch(cards.owner, booking.id, { status: "no_show" });
    await collect(cards.owner, booking, 4000);
    // The guest hears of it, with what they accepted.
    const charged = (await waitForMail({ to: booking.email, subject: "Gebühr zu Ihrer Reservierung" })).text.replace(/\u00a0/g, " ");
    expect(charged).toContain("hat 40 € von Ihrer Karte abgebucht.");
    expect(charged).toContain("kann das Restaurant bis zu 40 € berechnen");
    expect((await patch(cards.owner, booking.id, { status: "confirmed", refundFee: true })).status).toBe(200);
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect(await refunds(booking.paymentId)).toMatchObject([{ amount: 4000, reason: "corrected" }]);
    expect((await waitForMail({ to: booking.email, subject: "Erstattung von" })).text.replace(/\u00a0/g, " ")).toContain("Sie erhalten 40 €");
    expect(await detail(cards.owner, booking.id)).toMatchObject({ state: "card" });

    await patch(cards.owner, booking.id, { status: "no_show" });
    const again = await collect(cards.owner, booking, 2000, 4000);
    expect(again.status).toBe(200);
    expect((await payment(booking.paymentId)).paid - (await payment(booking.paymentId)).refunded).toBe(2000);
  });

  it("leaves the fee when nobody asks for it back", async () => {
    const booking = await paid(await book(cards, TIMES()));
    await visitBegan(booking);
    await patch(cards.owner, booking.id, { status: "no_show" });
    await collect(cards.owner, booking, 1000);
    await patch(cards.owner, booking.id, { status: "confirmed" });
    expect(await payment(booking.paymentId)).toMatchObject({ paid: 1000, refunded: 0 });
    expect(await detail(cards.owner, booking.id)).toMatchObject({ state: "collected", refundable: 1000 });
  });
});

describe("mails to the owner", () => {
  const outbox = (restaurantId: string, kind: string) =>
    db.select().from(schema.restaurantMailOutbox).where(and(eq(schema.restaurantMailOutbox.restaurantId, restaurantId), eq(schema.restaurantMailOutbox.kind, kind)));

  it("come once in the morning while a fee is possible, to the owners only, and not when it was collected", async () => {
    const home = await payingRestaurant(stripe, "card");
    const [open, done] = [await paid(await book(home, { time: "18:00" })), await paid(await book(home, { time: "20:00" }))];
    for (const booking of [open, done]) {
      await visitBegan(booking);
      await patch(home.owner, booking.id, { status: "no_show" });
    }
    await collect(home.owner, done, 4000);
    const owner = await member(home, "restaurant_owner");
    const drain = await import("@/lib/events/mail/drain");
    const sent: Json[] = [];
    // The next one: a mail that waits longer than a day is given up.
    const today = Date.parse(`${todayStr()}T08:00:00Z`);
    const nine = new Date(today > Date.now() ? today : today + DAY);
    await db.update(schema.guestPayments).set({ chargeableUntil: new Date(nine.getTime() + DAY / 2) }).where(eq(schema.guestPayments.id, open.paymentId));
    const run = () => drain.drainRestaurantMail({ now: nine, summaries: true, send: async (mail) => (sent.push(mail), true) });
    await run();
    await run();
    const mine = sent.filter((m) => m.to.includes(owner.email));
    expect(mine).toHaveLength(1);
    expect(mine[0].to).toHaveLength(2);
    expect(mine[0].html).toContain("Zahlt, 2 Personen");
    expect(mine[0].html.match(/bis zu 40/g)).toHaveLength(1);
    expect(await outbox(home.restaurant.id, "payment.fee_due")).toHaveLength(1);
  });

  it("tell of a dispute with what the guest accepted, once", async () => {
    const booking = await paid(await book(deposits, TIMES()));
    const dispute = stripe.dispute(booking.intent);
    for (const type of ["charge.dispute.created", "charge.dispute.updated"]) await deliver(stripe.event(type, dispute));
    const owner = await db.select().from(schema.users).where(eq(schema.users.orgId, deposits.orgId));
    const mail = await waitForMail({ to: owner[0].email, subject: "beanstandet" });
    expect(mail.text.replace(/\u00a0/g, " ")).toContain("40 € Anzahlung, wird mit Ihrer Rechnung verrechnet.");
    expect(await outbox(deposits.restaurant.id, "payment.dispute")).toHaveLength(1);
    expect(await detail(deposits.owner, booking.id)).toMatchObject({ state: "disputed", refundable: 0 });
  });
});

describe("refunds that do not go as planned", () => {
  const owed = async (booking: Booking) =>
    (await db.select().from(schema.paymentRefunds).where(eq(schema.paymentRefunds.paymentId, booking.paymentId))).sort((a, b) => b.amount - a.amount);

  it("gives back only the rest when the restaurant has refunded a part at Stripe meanwhile", async () => {
    const booking = await paid(await book(deposits, TIMES()));
    const dispute = stripe.dispute(booking.intent);
    await deliver(stripe.event("charge.dispute.created", dispute));
    await patch(deposits.owner, booking.id, { status: "cancelled" });
    // 40 € are written down, and the bank decides first. Then somebody gives back 10 € at Stripe.
    const charge = stripe.get(stripe.get(booking.intent).latest_charge);
    charge.amount_refunded += 1000;
    const theirs = stripe.add({ id: "re_theirs", object: "refund", account_: deposits.stripeAccount, amount: 1000, status: "succeeded", payment_intent: booking.intent, created: Math.floor(Date.now() / 1000), metadata: {} });
    expect((await deliver(stripe.event("refund.created", theirs))).body).toEqual({ received: true });
    expect(await owed(booking)).toMatchObject([{ amount: 3000, state: "requested" }, { amount: 1000, state: "succeeded" }]);

    dispute.status = "won";
    await deliver(stripe.event("charge.dispute.closed", dispute));
    await payments.work.workOnPayments();
    await until(() => owed(booking), (r) => r[0].state === "succeeded");
    expect(charge.amount_refunded).toBe(4000);
  });

  it("tells the owner when a refund comes back days later", async () => {
    const booking = await paid(await book(deposits, TIMES()));
    await patch(deposits.owner, booking.id, { status: "cancelled" });
    const [sent] = await until(() => owed(booking), (r) => r[0]?.state === "succeeded");
    await deliver(stripe.event("refund.failed", { ...stripe.get(sent.stripeRefundId!), status: "failed", failure_reason: "expired_or_canceled_card" }));
    const [owner] = await db.select().from(schema.users).where(eq(schema.users.orgId, deposits.orgId));
    const mail = await waitForMail({ to: owner.email, subject: "gescheitert" });
    expect(mail.text.replace(/\u00a0/g, " ")).toContain("40 € an einen Gast konnten nicht erstattet werden.");
    expect(await detail(deposits.owner, booking.id)).toMatchObject({ state: "refund_failed", refundable: 4000 });
  });
});

describe("the page Zahlungen", () => {
  it("has the fees and the payout of each payment as Stripe has them, and no names in the CSV", async () => {
    const home = await payingRestaurant(stripe, "deposit");
    const [first, second] = [await paid(await book(home, { time: "18:00" })), await paid(await book(home, { time: "20:00" }))];
    await request(`/api/admin/payments/${second.paymentId}/refund`, { method: "POST", jar: home.owner, json: { amount: 1000, refunded: 0 } });
    // The bill gets what is left.
    expect(await detail(home.owner, second.id)).toMatchObject({ state: "deposit", stateAmount: 3000 });
    for (const { paymentId } of [first, second]) await until(() => attempts(paymentId), (a) => a[0].stripeFee !== null && !a[0].feeUnread);
    const tomorrow = new Date(Date.now() + DAY);
    stripe.payout([first.intent], tomorrow);

    const page = (await request("/api/admin/payments", { jar: home.owner })).json<Json>();
    expect(page.account.next).toEqual({ amount: 4000 - 85 - 60, on: dateStrInTz(tomorrow), to: "DE•• 4321" });
    const rowOf = (booking: Booking) => page.rows.find((r: Json) => r.stripeId === booking.intent);
    expect(rowOf(first)).toMatchObject({ what: "Anzahlung", amount: 4000, refunded: 0, stripeFee: 85, ourFee: 60, net: 3855, payout: { on: dateStrInTz(tomorrow) }, state: "paid" });
    // Of 60 cents 15 went back with the refund.
    expect(rowOf(second)).toMatchObject({ refunded: 1000, stripeFee: 85, ourFee: 45, net: 2870, payout: null, state: "refunded" });

    const csv = (await request("/api/admin/payments/export", { jar: home.owner })).body;
    expect(csv).toContain("40,00;10,00;0,00;0,85;0,45;28,70");
    expect(csv).not.toContain("Zahlt");
    expect((await request("/api/admin/payments", { jar: cards.owner })).json<Json>().rows.map((r: Json) => r.stripeId)).not.toContain(first.intent);
  });

  it("shows somebody of one restaurant neither the other restaurants of the organisation nor the payout", async () => {
    const home = await payingRestaurant(stripe, "deposit");
    const { restaurant: sister } = await createBookableRestaurant({ orgId: home.orgId, guaranteeMode: "deposit", guaranteeFromPartySize: 2 });
    const there = await paid(await book({ ...home, restaurant: sister }));
    const owner = await member(home, "restaurant_owner");
    expect((await request("/api/admin/payments", { jar: owner.jar })).json<Json>()).toMatchObject({ account: { next: null }, rows: [] });
    const all = (await request("/api/admin/payments", { jar: home.owner })).json<Json>();
    expect(all).toMatchObject({ severalRestaurants: true, rows: [{ stripeId: there.intent }] });
  });
});

describe("webhooks about money", () => {
  it("say the amount and carry nothing of Stripe", async () => {
    const booking = await paid(await book(deposits, TIMES()));
    const [hook] = await db
      .insert(schema.webhooks)
      .values({ restaurantId: deposits.restaurant.id, name: "Kasse", url: "https://hooks.example.invalid/x", secret: "whsec_test", events: ["payment.refunded"] })
      .returning();
    await request(`/api/admin/payments/${booking.paymentId}/refund`, { method: "POST", jar: deposits.owner, json: { amount: 500, refunded: 0 } });
    const [row] = await until(() => db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id)), (r) => r.length > 0);
    const body = JSON.parse(row.body!);
    expect(body.data).toMatchObject({ amount: 500, payment: { id: booking.paymentId, kind: "deposit", refunded: 500, reservationId: booking.id }, guest: { lastName: "Zahlt" } });
    expect(row.body).not.toMatch(/cus_|pm_|pi_/);
  });
});
