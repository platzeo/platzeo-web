/**
 * Guests who pay: a card on file or a deposit for a reservation. Money and
 * table have to end right in every order of events, when an answer of Stripe
 * gets lost and when two people act at the same moment.
 *
 * Stripe is the stand-in of tests/helpers/fake-stripe-connect.ts.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createUser } from "../helpers/fixtures";
import {
  VISIT_DATE,
  attempts,
  book,
  payingRestaurant,
  payment,
  payments,
  refunds,
  reservation,
  until,
  type Booking,
  type Json,
  type PayingRestaurant,
} from "../helpers/guest-payments";
import { request } from "../helpers/http";
import { expectNoMail, mailLink, waitForMail } from "../helpers/mailpit";

const MINUTE = 60_000;
const DAY = 86_400_000;
const inMinutes = (n: number) => new Date(Date.now() + n * MINUTE);

let stripe: FakeConnect;
let cards: PayingRestaurant;
let deposits: PayingRestaurant;
/** Every booking of this file gets a time of its own: 11:00, 11:30, … on one day after the other. */
let slot = 0;
const nextSlot = () => {
  const n = slot++;
  const date = new Date(Date.parse(`${VISIT_DATE}T12:00:00Z`) + Math.floor(n / 6) * DAY).toISOString().slice(0, 10);
  return { date, time: `${11 + (n % 6) * 2 - (n % 6 > 4 ? 1 : 0)}:00` };
};
const bookCard = (values: Json = {}) => book(cards, { ...nextSlot(), ...values });
const bookDeposit = (values: Json = {}) => book(deposits, { ...nextSlot(), ...values });

const deliver = (event: ReturnType<FakeConnect["event"]>) => payments.webhook.handleConnectWebhook(stripe.signed(event));
const work = (now?: Date) => payments.work.workOnPayments({ now });

/** The guest pays and the event arrives. */
async function paid(booking: Booking): Promise<Booking> {
  const intent = stripe.guestPays(booking.intent);
  expect((await deliver(stripe.event(`${intent.object}.succeeded`, intent))).status).toBe(200);
  return booking;
}

const patch = (home: PayingRestaurant, id: string, json: Json) =>
  request(`/api/admin/reservations/${id}`, { method: "PATCH", jar: home.owner, json });

const guestCancels = (home: PayingRestaurant, id: string) =>
  payments.change.changeReservation({
    restaurantId: home.restaurant.id,
    id,
    by: { guest: null },
    patch: (r) => (r.status === "pending" || r.status === "confirmed" ? { status: "cancelled" } : null),
  });

/** As if the visit had been moved: the deadline the guest accepted is over. */
async function deadlinePassed(booking: Booking) {
  const [row] = await db.select().from(schema.paymentTerms).where(eq(schema.paymentTerms.paymentId, booking.paymentId));
  await db
    .update(schema.paymentTerms)
    .set({ terms: { ...row.terms, deadline: new Date(Date.now() - MINUTE).toISOString() } })
    .where(eq(schema.paymentTerms.paymentId, booking.paymentId));
}

/** The visit has begun two hours ago. */
async function visitBegan(booking: Booking) {
  const began = new Date(Date.now() - 120 * MINUTE);
  await db
    .update(schema.reservations)
    .set({ date: dateStrInTz(began), time: timeStrInTz(began), tableId: null, combinedTableIds: [] })
    .where(eq(schema.reservations.id, booking.id));
}

async function noShow(booking: Booking) {
  await visitBegan(booking);
  expect((await patch(cards, booking.id, { status: "no_show" })).status).toBe(200);
}

beforeAll(async () => {
  await resetDb();
  stripe = await startFakeConnect();
  [cards, deposits] = [await payingRestaurant(stripe, "card"), await payingRestaurant(stripe, "deposit")];
});
afterAll(() => stripe?.close());
const nobodyAway = () => db.update(schema.paymentAccounts).set({ awayUntil: null, awayCount: 0 });
beforeEach(async () => {
  Object.assign(stripe, { down: false, dropAnswers: 0, dropOnly: null, hold: null, refuse: null, bank: "yes", hideFees: false });
  await nobodyAway();
});

describe("a booking that has to be paid", () => {
  it("is refused with the terms until the guest has accepted them, and then holds the table", async () => {
    const wish = { ...nextSlot(), partySize: 2, firstName: "Greta", lastName: "Zahlt", email: uniqueEmail("gast") };
    const url = `/api/booking/${deposits.restaurant.slug}/reserve`;
    const refused = await request(url, { method: "POST", json: wish });
    expect(refused.status).toBe(409);
    const { code, guarantee } = refused.json<Json>();
    expect(code).toBe("GUARANTEE_REQUIRED");
    expect(guarantee).toMatchObject({ kind: "deposit", amount: 4000 });
    expect((await request(url, { method: "POST", json: { ...wish, guarantee: "deposit-1-1-x" } })).status).toBe(409);

    const accepted = await request(url, { method: "POST", json: { ...wish, guarantee: guarantee.id } });
    expect(accepted.status).toBe(201);
    const answer = accepted.json<Json>();
    expect(answer.payment.stripe).toMatchObject({ account: deposits.stripeAccount, publishableKey: "pk_test_fake" });
    const row = await reservation(answer.id);
    expect(row).toMatchObject({ status: "pending", waitingFor: "payment" });
    expect(row.tableId).not.toBeNull();
    const id = answer.payment.token.split(".")[0];
    const [terms] = await db.select().from(schema.paymentTerms).where(eq(schema.paymentTerms.paymentId, id));
    expect(terms.terms).toMatchObject({ amount: 4000, text: guarantee.text });
    const [intent] = stripe.callsTo("POST", /payment_intents$/).slice(-1);
    expect(intent).toMatchObject({ account: deposits.stripeAccount, params: { amount: "4000", application_fee_amount: "60" } });

  });

  it("goes on with its payment in the same browser only, and tells anybody else nothing about it", async () => {
    const [open, done] = [await bookDeposit(), await paid(await bookDeposit())];
    const url = `/api/booking/${deposits.restaurant.slug}/reserve`;
    // The answer got lost and the guest presses again: the same payment, no second table.
    const again = (await request(url, { method: "POST", json: open.request })).json<Json>();
    expect([again.id, again.payment.token]).toEqual([open.id, open.token]);

    const strangers = [];
    for (const { request: wish, id } of [open, done]) {
      const res = await request(url, { method: "POST", json: { ...wish, browserKey: crypto.randomUUID() } });
      const answer = res.json<Json>();
      expect(answer.id).toBe(id);
      strangers.push([res.status, Object.keys(answer).sort(), answer.status]);
    }
    // The same for a booking that is paid and for one that waits.
    expect(strangers[0]).toEqual(strangers[1]);
    expect(strangers[0][1]).not.toContain("payment");
    // The way to the payment goes to the address of the booking.
    const mail = await waitForMail({ to: open.email });
    expect(mailLink(mail, "/pay?")).toContain(encodeURIComponent(open.token));
  });

  it("gives its place in the allowance back when nobody pays, also when the visit has begun", async () => {
    const booking = await bookCard();
    await visitBegan(booking);
    await work(inMinutes(16));
    expect((await reservation(booking.id)).status).toBe("cancelled");
    const [usage] = await db.select().from(schema.reservationUsage).where(eq(schema.reservationUsage.reservationId, booking.id));
    expect(usage.releasedAt).not.toBeNull();
  });

  it("is told apart from one that waits for the mail, also when the previous version makes it", async () => {
    const [guest] = await db.select().from(schema.guests).limit(1);
    const [row] = await db
      .insert(schema.reservations)
      .values({ restaurantId: guest.restaurantId, guestId: guest.id, date: VISIT_DATE, time: "12:00", partySize: 2, status: "pending" })
      .returning();
    expect(row.waitingFor).toBe("request");
    const confirmation = { reservationId: row.id, token: crypto.randomUUID(), expiresAt: inMinutes(30) };
    await db.insert(schema.bookingVerifications).values(confirmation);
    expect((await reservation(row.id)).waitingFor).toBe("verification");
    await db.update(schema.bookingVerifications).set({ verifiedAt: new Date() }).where(eq(schema.bookingVerifications.reservationId, row.id));
    expect((await reservation(row.id)).waitingFor).toBe("request");
  });

  it("is no request for the restaurant: nobody can confirm or move it, nobody gets a mail", async () => {
    const booking = await bookCard();
    for (const change of [{ status: "confirmed" }, { status: "seated" }, { time: "21:00" }, { partySize: 3 }, { tableId: null }]) {
      const res = await patch(cards, booking.id, change);
      expect([res.status, res.json<Json>().code]).toEqual([409, "RESERVATION_AWAITS_PAYMENT"]);
    }
    const open = (await request("/api/admin/reservations?requests=open", { jar: cards.owner })).json<Json[]>();
    expect(open.map((r) => r.id)).not.toContain(booking.id);
    const push = await db.select().from(schema.pushOutbox).where(eq(schema.pushOutbox.reservationId, booking.id));
    expect(push).toEqual([]);
    await expectNoMail(booking.email, 500);

    await paid(booking);
    expect(await reservation(booking.id)).toMatchObject({ status: "confirmed", waitingFor: null });
    expect((await waitForMail({ to: booking.email })).subject).toBeTruthy();
    expect(await payment(booking.paymentId)).toMatchObject({ status: "secured", paid: 0 });
  });

  it("becomes a request when the restaurant decides itself, and the card goes when it declines", async () => {
    const home = await payingRestaurant(stripe, "card", { confirmationMode: "request" });
    const booking = await paid(await book(home));
    expect(await reservation(booking.id)).toMatchObject({ status: "pending", waitingFor: "request" });
    const { stripePaymentMethodId } = await payment(booking.paymentId);
    expect((await patch(home, booking.id, { status: "cancelled" })).status).toBe(200);
    await until(() => payment(booking.paymentId), (p) => p.status === "released" && p.cardRemovedAt !== null);
    expect(stripe.get(stripePaymentMethodId!).detached).toBe(true);
  });

  it("becomes a request for a guest who often did not come, on the same terms as for everybody", async () => {
    const home = await payingRestaurant(stripe, "deposit", { noShowAsksFirst: true });
    const email = uniqueEmail("fehlt");
    await db.insert(schema.guests).values({ restaurantId: home.restaurant.id, firstName: "Greta", lastName: "Zahlt", email, noShowCount: 2 });
    const booking = await paid(await book(home, { email }));
    expect(await reservation(booking.id)).toMatchObject({ status: "pending", waitingFor: "request" });
    expect((await patch(home, booking.id, { status: "cancelled" })).status).toBe(200);
    expect(await until(() => payment(booking.paymentId), (p) => p.refunded > 0)).toMatchObject({ refunded: 4000 });
  });

  it("goes through without a guarantee when the account cannot take payments, and the owner hears of it", async () => {
    const home = await payingRestaurant(stripe, "deposit");
    stripe.refuse = { path: /payment_intents$/, status: 403, error: { type: "invalid_request_error", code: "account_invalid", message: "no access" } };
    const wish = { date: VISIT_DATE, time: "19:00", partySize: 2 };
    const { guarantee } = (
      await request(`/api/booking/${home.restaurant.slug}/guarantee?date=${wish.date}&time=${wish.time}&partySize=2`)
    ).json<Json>();
    const res = await request(`/api/booking/${home.restaurant.slug}/reserve`, {
      method: "POST",
      json: { ...wish, firstName: "Ohne", lastName: "Garantie", email: uniqueEmail("ohne"), guarantee: guarantee.id },
    });
    expect(res.json<Json>()).toMatchObject({ status: "confirmed" });
    expect(res.json<Json>().payment).toBeUndefined();
    const [row] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.subjectId, res.json<Json>().id));
    expect(row.status).toBe("skipped");
    const [org] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, home.orgId));
    expect((await waitForMail({ to: org.billingEmail })).subject).toContain("Gäste können gerade keine Karte");
  });
});

describe("events of Stripe", () => {
  it("end the same in every order, and when each comes twice", async () => {
    const booking = await bookDeposit();
    const processing = stripe.event("payment_intent.processing", { ...stripe.get(booking.intent), status: "processing" });
    const intent = stripe.guestPays(booking.intent);
    const events = [
      processing,
      stripe.event("payment_intent.succeeded", intent),
      stripe.event("refund.created", { id: "re_dashboard", object: "refund", account_: deposits.stripeAccount, amount: 1000, status: "pending", payment_intent: intent.id }),
      stripe.event("refund.updated", { id: "re_dashboard", object: "refund", account_: deposits.stripeAccount, amount: 1000, status: "succeeded", payment_intent: intent.id }),
    ];
    const orders = events.flatMap((a) => events.flatMap((b) => events.flatMap((c) => events.map((d) => [a, b, c, d]))))
      .filter((order) => new Set(order).size === 4);
    expect(orders).toHaveLength(24);
    for (const [n, order] of orders.entries()) {
      // The same booking from the start, and events Stripe has not sent before.
      await db.delete(schema.paymentRefunds).where(eq(schema.paymentRefunds.paymentId, booking.paymentId));
      await db.update(schema.guestPayments).set({ status: "open", refunded: 0 }).where(eq(schema.guestPayments.id, booking.paymentId));
      await db.update(schema.paymentAttempts).set({ state: "open", endedAt: null }).where(eq(schema.paymentAttempts.paymentId, booking.paymentId));
      await db.update(schema.reservations).set({ status: "pending", waitingFor: "payment" }).where(eq(schema.reservations.id, booking.id));
      for (const event of order) {
        const sent = { ...event, id: `${event.id}_${n}` };
        for (let times = n % 4 === 0 ? 2 : 1; times > 0; times--) expect((await deliver(sent)).status).toBe(200);
      }
      await payments.webhook.processWaitingEvents();
      const told = order.map((e) => e.type).join(", ");
      expect(await payment(booking.paymentId), told).toMatchObject({ status: "paid", paid: 4000, refunded: 1000 });
      expect(await refunds(booking.paymentId), told).toMatchObject([{ state: "succeeded", stripeRefundId: "re_dashboard" }]);
      expect(await reservation(booking.id), told).toMatchObject({ status: "confirmed" });
    }
  });

  it("change nothing without our signature, for another account or for the other mode", async () => {
    const booking = await bookDeposit();
    const intent = stripe.guestPays(booking.intent);
    const event = stripe.event("payment_intent.succeeded", intent);
    expect((await payments.webhook.handleConnectWebhook(stripe.signed(event, "whsec_somebody_else"))).status).toBe(400);
    expect((await deliver({ ...event, id: "evt_live", livemode: true })).body).toMatchObject({ ignored: true });
    expect((await deliver({ ...event, id: "evt_foreign", account: cards.stripeAccount })).body).toMatchObject({ failed: true });
    const platform = { ...event, id: "evt_platform" } as Json;
    delete platform.account;
    expect((await deliver(platform as typeof event)).body).toMatchObject({ ignored: true });
    expect(await reservation(booking.id)).toMatchObject({ status: "pending", waitingFor: "payment" });
    expect((await deliver(event)).body).toEqual({ received: true });
    expect(await reservation(booking.id)).toMatchObject({ status: "confirmed" });
  });
});

describe("a payment at the same moment as", () => {
  // Several rounds: which of the two gets the lock first is a matter of chance.
  const ROUNDS = [1, 2, 3, 4];
  const atOnce = async (booking: Booking, other: () => Promise<unknown>) => {
    const intent = stripe.guestPays(booking.intent);
    const event = stripe.event("payment_intent.succeeded", intent);
    await Promise.all([deliver(event), other(), deliver(event)]);
    await work();
    return intent;
  };

  it.each(ROUNDS)("the end of its time: the payment wins (%i)", async () => {
    const booking = await bookDeposit();
    await atOnce(booking, () => work(inMinutes(16)));
    expect(await reservation(booking.id)).toMatchObject({ status: "confirmed" });
    expect(await payment(booking.paymentId)).toMatchObject({ status: "paid", paid: 4000, refunded: 0 });
  });

  it.each(ROUNDS)("a cancellation by staff: the cancellation wins and the money goes back (%i)", async () => {
    const booking = await bookDeposit();
    const intent = await atOnce(booking, () => patch(deposits, booking.id, { status: "cancelled" }));
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect(await refunds(booking.paymentId)).toHaveLength(1);
    expect(await reservation(booking.id)).toMatchObject({ status: "cancelled" });
    expect(stripe.get(intent.latest_charge).amount_refunded).toBe(4000);
  });

  it.each(ROUNDS)("a cancellation by the guest: the cancellation wins and the money goes back (%i)", async () => {
    const booking = await bookDeposit();
    const intent = await atOnce(booking, () => guestCancels(deposits, booking.id));
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect(await reservation(booking.id)).toMatchObject({ status: "cancelled" });
    expect(stripe.get(intent.latest_charge).amount_refunded).toBe(4000);
  });
});

describe("the 15 minutes", () => {
  it("end the payment at Stripe and give the table back", async () => {
    const booking = await bookCard();
    await work(inMinutes(14));
    expect((await reservation(booking.id)).status).toBe("pending");
    await work(inMinutes(16));
    expect(await reservation(booking.id)).toMatchObject({ status: "cancelled", waitingFor: null });
    expect(await payment(booking.paymentId)).toMatchObject({ status: "expired" });
    expect(stripe.get(booking.intent).status).toBe("canceled");
    const view = (await request(`/api/booking/${cards.restaurant.slug}/payment?token=${booking.token}`)).json<Json>();
    expect(view).toMatchObject({ state: "expired", stripe: null });
  });

  it("are longer while Stripe does not answer, but the table goes after an hour and late money goes back", async () => {
    const booking = await bookDeposit();
    stripe.down = true;
    await work(inMinutes(30));
    expect((await reservation(booking.id)).status).toBe("pending");
    await work(inMinutes(61));
    expect((await reservation(booking.id)).status).toBe("cancelled");
    stripe.down = false;
    await nobodyAway();
    await paid(booking);
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect((await reservation(booking.id)).status).toBe("cancelled");
    expect(await payment(booking.paymentId)).toMatchObject({ status: "expired", paid: 4000, refunded: 4000 });
  });

  it("end at once when the guest goes back to pick another time", async () => {
    const booking = await bookCard();
    const res = await request(`/api/booking/${cards.restaurant.slug}/payment?token=${booking.token}`, { method: "DELETE" });
    expect(res.status).toBe(204);
    expect((await reservation(booking.id)).status).toBe("cancelled");
    await until(async () => stripe.get(booking.intent).status, (s) => s === "canceled");
  });
});

describe("a fee", () => {
  const collect = (booking: Booking, amount: number, collected = 0) =>
    request(`/api/admin/payments/${booking.paymentId}/collect`, { method: "POST", jar: cards.owner, json: { amount, collected } });
  const chargesOf = (booking: Booking) =>
    stripe.list("payment_intent").filter((i) => i.metadata.payment === booking.paymentId && i.status === "succeeded");

  it("is charged once when two people collect it at the same moment", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    const answers = await Promise.all([collect(booking, 2000), collect(booking, 2000), collect(booking, 2000)]);
    for (const res of answers) expect([200, 409]).toContain(res.status);
    expect(answers.some((res) => res.status === 200)).toBe(true);
    expect(chargesOf(booking)).toMatchObject([{ amount: 2000, application_fee_amount: 30 }]);
    expect(await payment(booking.paymentId)).toMatchObject({ status: "paid", paid: 2000 });
  });

  it("is charged once when the first answer of Stripe never arrives", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    // The request and the retry of the SDK both lose their answer.
    stripe.dropAnswers = 2;
    expect((await collect(booking, 4000)).json<Json>().code).toBe("STRIPE_AWAY");
    expect((await collect(booking, 4000)).json<Json>()).toEqual({ paid: 4000, waitsForGuestUntil: null });
    expect(chargesOf(booking)).toHaveLength(1);
  });

  it("never exceeds what the guest agreed to, whatever the code asks for", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    expect((await collect(booking, 4001)).json<Json>().code).toBe("AMOUNT_TOO_HIGH");
    const attempt = (amount: number) =>
      db.insert(schema.paymentAttempts).values({ paymentId: booking.paymentId, purpose: "collect", amount, idempotencyKey: crypto.randomUUID() });
    await expect(attempt(4001)).rejects.toMatchObject({ cause: { constraint_name: "guest_payments_taken" } });
    await attempt(1000);
    await expect(attempt(1000)).rejects.toMatchObject({ cause: { constraint_name: "payment_attempts_one_open_idx" } });
  });

  it("cannot be collected before the visit begins", async () => {
    const booking = await paid(await bookCard());
    expect((await patch(cards, booking.id, { status: "no_show" })).status).toBe(200);
    expect((await collect(booking, 4000)).json<Json>().code).toBe("TOO_EARLY");
    expect(chargesOf(booking)).toEqual([]);
  });

  it("the bank declines is paid by the guest through a link, with another card, for a week from the mail", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    const { stripePaymentMethodId } = await payment(booking.paymentId);
    stripe.bank = "authentication_required";
    const answer = (await collect(booking, 4000)).json<Json>();
    expect(answer.paid).toBe(0);
    expect(Date.parse(answer.waitsForGuestUntil)).toBeGreaterThan(Date.now() + 6 * DAY);
    const mail = await waitForMail({ to: booking.email, subject: "Zahlung an" });
    const token = new URL(mailLink(mail, "/pay?")).searchParams.get("token")!;
    // The declined card is of no use any more.
    await until(async () => stripe.get(stripePaymentMethodId!).detached, (gone) => gone === true);
    const admin = await request(`/api/admin/reservations/${booking.id}/payment`, { jar: cards.owner });
    expect(admin.json<Json>().payment).toMatchObject({ state: "waits_for_guest", stateAmount: 4000 });

    const page = (which = token) => request(`/api/booking/${cards.restaurant.slug}/payment?token=${which}`);
    // The link of the booking knows nothing of a fee.
    expect((await page(booking.token)).json<Json>()).toMatchObject({ purpose: "booking", state: "done", stripe: null });
    const view = (await page()).json<Json>();
    expect(view).toMatchObject({ purpose: "fee", state: "open", amount: 4000 });
    stripe.guestPays(view.stripe.clientSecret.split("_secret_")[0]);
    expect((await page()).json<Json>()).toMatchObject({ purpose: "fee", state: "done" });
    expect(await payment(booking.paymentId)).toMatchObject({ status: "paid", paid: 4000 });
    expect(chargesOf(booking)).toHaveLength(1);
  });

  it("nobody pays is given up after the week", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    stripe.bank = "card_declined";
    await collect(booking, 4000);
    await work(new Date(Date.now() + 8 * DAY));
    expect((await attempts(booking.paymentId))[1].state).toBe("canceled");
    expect(await payment(booking.paymentId)).toMatchObject({ paid: 0, taken: 0 });
  });

  it("is charged once when a request is on its way while its key runs out", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    const aged = (hours: number) =>
      db
        .update(schema.paymentAttempts)
        .set({ createdAt: new Date(Date.now() - hours * 60 * MINUTE), updatedAt: new Date(Date.now() - 2 * MINUTE) })
        .where(and(eq(schema.paymentAttempts.paymentId, booking.paymentId), eq(schema.paymentAttempts.purpose, "collect")));
    const collection = async () => (await attempts(booking.paymentId)).filter((a) => a.purpose === "collect");
    stripe.down = true;
    await collect(booking, 4000);
    stripe.down = false;
    await aged(19);

    // The server sends it once more, and it is on its way for hours.
    let arrive = () => {};
    stripe.hold = { path: /payment_intents$/, until: new Promise((resolve) => (arrive = resolve)) };
    const sent = stripe.callsTo("POST", /payment_intents$/).length;
    const pressed = collect(booking, 4000);
    await until(async () => stripe.callsTo("POST", /payment_intents$/).length, (n) => n > sent);
    await aged(24);
    // This process is another one: it finds nothing at Stripe, and leaves the attempt alone.
    await nobodyAway();
    await work();
    expect(await collection()).toMatchObject([{ state: "creating" }]);
    arrive();
    expect((await pressed).json<Json>().paid).toBe(4000);
    expect(chargesOf(booking)).toHaveLength(1);
  });

  it("is not sent again once its key is 20 hours old, and starts anew after 23", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    stripe.down = true;
    await collect(booking, 4000);
    stripe.down = false;
    const aged = (hours: number) =>
      db
        .update(schema.paymentAttempts)
        .set({ createdAt: new Date(Date.now() - hours * 60 * MINUTE) })
        .where(and(eq(schema.paymentAttempts.paymentId, booking.paymentId), eq(schema.paymentAttempts.purpose, "collect")));
    await aged(21);
    const sent = stripe.callsTo("POST", /payment_intents$/).length;
    expect((await collect(booking, 4000)).json<Json>().code).toBe("STRIPE_AWAY");
    expect(stripe.callsTo("POST", /payment_intents$/)).toHaveLength(sent);
    await aged(24);
    expect((await collect(booking, 4000)).json<Json>().paid).toBe(4000);
    expect(chargesOf(booking)).toHaveLength(1);
  });

  it("stays withdrawn when the no-show comes back before Stripe answers: a yes goes back, a no asks nobody", async () => {
    const [yes, no] = [await paid(await bookCard({ partySize: 4 })), await paid(await bookCard({ partySize: 4 }))];
    stripe.bank = "processing";
    for (const booking of [yes, no]) {
      await noShow(booking);
      await collect(booking, 8000);
      // It was the wrong table, and there were three of them.
      expect((await patch(cards, booking.id, { status: "confirmed" })).status).toBe(200);
      expect((await patch(cards, booking.id, { partySize: 3 })).status).toBe(200);
      expect((await patch(cards, booking.id, { status: "no_show" })).status).toBe(200);
      expect((await payment(booking.paymentId)).amount).toBe(6000);
      const intent = stripe.get((await attempts(booking.paymentId))[1].stripeIntentId!);
      if (booking === yes) await deliver(stripe.event("payment_intent.succeeded", stripe.guestPays(intent.id)));
      else {
        intent.status = "requires_payment_method";
        await deliver(stripe.event("payment_intent.payment_failed", stripe.guestIsDeclined(intent.id)));
      }
    }
    await until(() => refunds(yes.paymentId), (r) => r[0]?.state === "succeeded");
    expect(await refunds(yes.paymentId)).toMatchObject([{ amount: 8000, reason: "corrected" }]);
    await until(() => attempts(no.paymentId), (a) => a[1].state === "canceled");
    const asked = await db
      .select()
      .from(schema.guestMailOutbox)
      .where(and(eq(schema.guestMailOutbox.kind, "reservation.fee"), eq(schema.guestMailOutbox.entityId, no.id)));
    expect(asked).toEqual([]);
    // The new no-show has a fee of its own, up to what three people agreed to.
    stripe.bank = "yes";
    for (const booking of [yes, no]) {
      const { paid: before } = await payment(booking.paymentId);
      expect((await collect(booking, 6000, before)).status).toBe(200);
      expect((await payment(booking.paymentId)).status).toBe("paid");
    }
  });

  it("closes an attempt with the payment locked first, so that nobody waits for each other", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    stripe.down = true;
    await collect(booking, 4000);
    stripe.down = false;
    await nobodyAway();
    const [, attempt] = await attempts(booking.paymentId);
    await db.update(schema.paymentAttempts).set({ createdAt: new Date(Date.now() - DAY), updatedAt: new Date(Date.now() - DAY) }).where(eq(schema.paymentAttempts.id, attempt.id));
    const gate = await sql.reserve();
    await gate`begin`;
    await gate`select 1 from guest_payments where id = ${booking.paymentId} for update`;
    const working = work();
    await until(async () => (await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length, (n) => n > 0);
    // Whoever holds the payment gets to its attempt.
    await gate`select 1 from payment_attempts where id = ${attempt.id} for update nowait`;
    await gate`commit`;
    gate.release();
    await working;
    expect((await attempts(booking.paymentId)).find((a) => a.id === attempt.id)!.state).toBe("failed");
  });

  it("is never charged by the worker, which finds a charge whose answer got lost through the customer", async () => {
    const aged = (booking: Booking) =>
      db
        .update(schema.paymentAttempts)
        .set({ createdAt: new Date(Date.now() - DAY), updatedAt: new Date(Date.now() - DAY) })
        .where(and(eq(schema.paymentAttempts.paymentId, booking.paymentId), eq(schema.paymentAttempts.purpose, "collect")));
    const [never, lost] = [await paid(await bookCard()), await paid(await bookCard())];
    for (const booking of [never, lost]) await noShow(booking);
    stripe.down = true;
    await collect(never, 4000);
    stripe.down = false;
    stripe.dropAnswers = 2;
    await collect(lost, 4000);
    for (const booking of [never, lost]) await aged(booking);

    await work(new Date(Date.now() + 8 * DAY));
    expect(chargesOf(never)).toEqual([]);
    expect((await attempts(never.paymentId)).find((a) => a.purpose === "collect")).toMatchObject({ state: "failed", errorCode: "no_answer" });
    expect(chargesOf(lost)).toHaveLength(1);
    expect((await payment(lost.paymentId)).paid).toBe(4000);
  });

  it("ends when staff take the no-show back, and goes back in full when it is charged all the same", async () => {
    const [open, charged] = [await paid(await bookCard()), await paid(await bookCard())];
    stripe.bank = "authentication_required";
    for (const booking of [open, charged]) {
      await noShow(booking);
      await collect(booking, 4000);
      // The bank says yes in the moment the no-show is taken back.
      if (booking === charged) stripe.guestPays((await attempts(charged.paymentId))[1].stripeIntentId!);
      expect((await patch(cards, booking.id, { status: "confirmed" })).status).toBe(200);
    }
    const [, attempt] = await attempts(open.paymentId);
    await until(async () => stripe.get(attempt.stripeIntentId!).status, (s) => s === "canceled");
    const [refund] = await until(() => refunds(charged.paymentId), (r) => r[0]?.state === "succeeded");
    expect(refund).toMatchObject({ amount: 4000, reason: "corrected" });
  });

  it("is for owner and manager, not for the host", async () => {
    const booking = await paid(await bookCard());
    await noShow(booking);
    const host = await createUser({ role: "host", restaurantId: cards.restaurant.id });
    const res = await request(`/api/admin/payments/${booking.paymentId}/collect`, {
      method: "POST", jar: await login(host.email, host.password), json: { amount: 100, collected: 0 },
    });
    expect(res.status).toBe(403);
    // And only in their own restaurant.
    const foreign = await request(`/api/admin/payments/${booking.paymentId}/collect`, {
      method: "POST", jar: deposits.owner, json: { amount: 100, collected: 0 },
    });
    expect(foreign.status).toBe(404);
    expect(chargesOf(booking)).toEqual([]);
  });
});

describe("cancelling and changing a guaranteed reservation", () => {
  it("removes the card in time, and keeps it for a fee after the deadline", async () => {
    const early = await paid(await bookCard());
    await guestCancels(cards, early.id);
    await until(() => payment(early.paymentId), (p) => p.cardRemovedAt !== null);
    expect((await payment(early.paymentId)).status).toBe("released");

    const late = await paid(await bookCard());
    await deadlinePassed(late);
    await guestCancels(cards, late.id);
    await work();
    expect(await payment(late.paymentId)).toMatchObject({ status: "secured", cardRemovedAt: null });
    // The day after the visit nobody can be charged any more.
    await work(new Date(Date.parse(`${(await reservation(late.id)).date}T23:59:00Z`) + 2 * DAY));
    expect((await payment(late.paymentId)).status).toBe("released");
  });

  it("gives a deposit back in time and when the restaurant cancels, not when the guest is late", async () => {
    const early = await paid(await bookDeposit());
    await guestCancels(deposits, early.id);
    await until(() => attempts(early.paymentId), (a) => a[0].feeReturned === 60);
    expect(await refunds(early.paymentId)).toMatchObject([{ state: "succeeded", amount: 4000, reason: "cancelled" }]);

    const late = await paid(await bookDeposit());
    await deadlinePassed(late);
    await guestCancels(deposits, late.id);
    expect(await payment(late.paymentId)).toMatchObject({ status: "paid", refunded: 0 });

    const theirs = await paid(await bookDeposit());
    await deadlinePassed(theirs);
    expect((await patch(deposits, theirs.id, { status: "cancelled" })).status).toBe(200);
    expect(await payment(theirs.paymentId)).toMatchObject({ refunded: 4000 });
  });

  it("keeps the card when the visit is moved while the worker is about to end the guarantee", async () => {
    const booking = await paid(await bookCard());
    const later = new Date(Date.parse(`${(await reservation(booking.id)).date}T23:59:00Z`) + 2 * DAY);
    const gate = await sql.reserve();
    await gate`begin`;
    await gate`select 1 from reservations where id = ${booking.id} for update`;
    const working = work(later);
    await until(async () => (await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length, (n) => n > 0);
    await gate`update guest_payments set chargeable_until = ${new Date(later.getTime() + DAY).toISOString()}::timestamptz where id = ${booking.paymentId}`;
    await gate`commit`;
    gate.release();
    await working;
    expect(await payment(booking.paymentId)).toMatchObject({ status: "secured", cardRemovedAt: null, endedAt: null });
  });

  it("does not call a card removed that Stripe has kept", async () => {
    const booking = await paid(await bookCard());
    stripe.refuse = { path: /detach$/, status: 400, error: { type: "invalid_request_error", code: "something_else", message: "no" } };
    await guestCancels(cards, booking.id);
    await work();
    expect(await payment(booking.paymentId)).toMatchObject({ status: "released", cardRemovedAt: null });
    stripe.refuse = null;
    await work();
    expect((await payment(booking.paymentId)).cardRemovedAt).not.toBeNull();
  });

  it("lowers the most that can be charged with the party, and never raises it", async () => {
    const booking = await paid(await bookCard({ partySize: 4 }));
    await patch(cards, booking.id, { partySize: 3 });
    expect((await payment(booking.paymentId)).amount).toBe(6000);
    await patch(cards, booking.id, { partySize: 4 });
    expect((await payment(booking.paymentId)).amount).toBe(6000);
  });
});

describe("money that goes back", () => {
  const refund = (booking: Booking, amount: number, refunded: number) =>
    request(`/api/admin/payments/${booking.paymentId}/refund`, { method: "POST", jar: deposits.owner, json: { amount, refunded, reason: "Kulanz" } });

  it("is sent once, in parts, with our share, and never more than was paid", async () => {
    const booking = await paid(await bookDeposit());
    const both = await Promise.all([refund(booking, 1000, 0), refund(booking, 1000, 0)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await refund(booking, 3001, 1000)).json<Json>().code).toBe("AMOUNT_TOO_HIGH");
    expect((await refund(booking, 3000, 1000)).json<Json>()).toEqual({ paid: 4000, refunded: 4000 });
    // Our share as Stripe counts it, also when it shows up late.
    await until(() => attempts(booking.paymentId), (a) => a[0].feeReturned === 60 && !a[0].feeUnread);
    expect(stripe.get(stripe.get(booking.intent).latest_charge).amount_refunded).toBe(4000);
  });

  it("is not sent twice when the answer got lost and a dispute comes in between", async () => {
    const booking = await paid(await bookDeposit());
    Object.assign(stripe, { dropAnswers: 2, dropOnly: (call: Json) => call.method === "POST" && call.path === "/v1/refunds" });
    expect((await refund(booking, 1000, 0)).status).toBe(200);
    const atStripe = () => stripe.get(stripe.get(booking.intent).latest_charge).amount_refunded;
    expect(atStripe()).toBe(1000);
    const dispute = stripe.dispute(booking.intent, 3000);
    await deliver(stripe.event("charge.dispute.created", dispute));
    await work();
    dispute.status = "won";
    await deliver(stripe.event("charge.dispute.closed", dispute));
    // The request that lost its answer is dead by now.
    await db.update(schema.paymentRefunds).set({ leasedUntil: null }).where(eq(schema.paymentRefunds.paymentId, booking.paymentId));
    await nobodyAway();
    await work();
    await until(() => refunds(booking.paymentId), (r) => r[0].state === "succeeded");
    expect(atStripe()).toBe(1000);
  });

  it("is only what is left when the bank gave the guest a part meanwhile", async () => {
    const booking = await paid(await bookDeposit());
    stripe.down = true;
    await guestCancels(deposits, booking.id);
    await work();
    expect(await refunds(booking.paymentId)).toMatchObject([{ state: "requested", amount: 4000 }]);
    const dispute = Object.assign(stripe.dispute(booking.intent, 1000), { status: "lost" });
    await deliver(stripe.event("charge.dispute.closed", dispute));
    stripe.down = false;
    await db.update(schema.paymentRefunds).set({ leasedUntil: null }).where(eq(schema.paymentRefunds.paymentId, booking.paymentId));
    await nobodyAway();
    await work();
    await until(() => refunds(booking.paymentId), (r) => r[0].state === "succeeded");
    expect(await refunds(booking.paymentId)).toMatchObject([{ amount: 3000 }]);
  });

  it("counts again when the bank sends it back", async () => {
    const booking = await paid(await bookDeposit());
    await refund(booking, 4000, 0);
    const [row] = await refunds(booking.paymentId);
    const failed = { ...stripe.get(row.stripeRefundId!), status: "failed", failure_reason: "lost_or_stolen_card" };
    await deliver(stripe.event("refund.failed", failed));
    // An event from before that arrives now does not change it.
    await deliver(stripe.event("refund.updated", { ...failed, status: "succeeded" }));
    expect(await refunds(booking.paymentId)).toMatchObject([{ state: "failed", errorCode: "lost_or_stolen_card" }]);
    expect((await payment(booking.paymentId)).refunded).toBe(0);
  });

  it("waits for the bank while a dispute is open, and our share goes back when it is lost", async () => {
    const booking = await paid(await bookDeposit());
    const dispute = stripe.dispute(booking.intent);
    await deliver(stripe.event("charge.dispute.created", dispute));
    expect((await refund(booking, 1000, 0)).json<Json>().code).toBe("DISPUTE_OPEN");
    // The restaurant owes it now, and the bank decides who pays it.
    await guestCancels(deposits, booking.id);
    await work();
    expect(await refunds(booking.paymentId)).toMatchObject([{ state: "requested", amount: 4000 }]);

    dispute.status = "lost";
    await deliver(stripe.event("charge.dispute.closed", dispute));
    await deliver(stripe.event("charge.dispute.updated", { ...dispute, status: "under_review" }));
    await until(() => attempts(booking.paymentId), (a) => a[0].feeReturned === 60);
    expect(stripe.get(stripe.get(stripe.get(booking.intent).latest_charge).application_fee).amount_refunded).toBe(60);
    await until(() => refunds(booking.paymentId), (r) => r[0].state === "canceled");
  });

  it("waits while a dispute is open that nobody told us about, and goes out when it is won", async () => {
    const booking = await paid(await bookDeposit());
    const dispute = stripe.dispute(booking.intent);
    await guestCancels(deposits, booking.id);
    await until(() => db.select().from(schema.paymentDisputes).where(eq(schema.paymentDisputes.stripeDisputeId, dispute.id)), (d) => d.length === 1);
    expect(await refunds(booking.paymentId)).toMatchObject([{ state: "requested" }]);
    dispute.status = "won";
    await deliver(stripe.event("charge.dispute.closed", dispute));
    const [refund] = await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect(refund.amount).toBe(4000);
  });

  it("brings our share back as Stripe counts it, for a lost dispute and for refunds", async () => {
    const partly = await paid(await bookDeposit());
    const dispute = stripe.dispute(partly.intent, 1000);
    dispute.status = "lost";
    for (const type of ["charge.dispute.created", "charge.dispute.closed"]) await deliver(stripe.event(type, dispute));
    await until(() => attempts(partly.paymentId), (a) => a[0].feeReturned === 15);

    const booking = await paid(await bookDeposit());
    stripe.hideFees = true;
    await refund(booking, 1000, 0);
    await refund(booking, 3000, 1000);
    await work();
    await until(() => attempts(booking.paymentId), (a) => a[0].feeUnread && !a[0].leasedUntil);
    stripe.hideFees = false;
    await work();
    await until(() => attempts(booking.paymentId), (a) => a[0].feeReturned === 60 && !a[0].feeUnread);
  });
});

describe("the daily comparison", () => {
  it("settles a refund whose last event never came", async () => {
    const booking = await paid(await bookDeposit());
    await request(`/api/admin/payments/${booking.paymentId}/refund`, { method: "POST", jar: deposits.owner, json: { amount: 4000, refunded: 0 } });
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    await db.update(schema.paymentRefunds).set({ state: "pending" }).where(eq(schema.paymentRefunds.paymentId, booking.paymentId));
    await payments.compare.comparePayments();
    expect(await refunds(booking.paymentId)).toMatchObject([{ state: "succeeded" }]);
  });

  it("finds what differs, says it once and closes it when it is gone", async () => {
    const home = await payingRestaurant(stripe, "deposit");
    const booking = await paid(await book(home));
    const later = new Date(Date.now() + 2 * 3_600_000);
    const open = () =>
      db.select().from(schema.paymentDifferences).where(and(eq(schema.paymentDifferences.accountId, home.accountId)));
    await payments.compare.comparePayments(later);
    expect(await open()).toEqual([]);

    const charge = stripe.get(stripe.get(booking.intent).latest_charge);
    charge.amount = 4100;
    await payments.compare.comparePayments(later);
    await payments.compare.comparePayments(later);
    expect(await open()).toMatchObject([{ about: booking.intent, resolvedAt: null }]);
    expect((await open())[0].detail).toContain("41\u00a0€");
    // Nothing was repaired.
    expect((await payment(booking.paymentId)).paid).toBe(4000);

    charge.amount = 4000;
    await payments.compare.comparePayments(later);
    expect((await open())[0].resolvedAt).not.toBeNull();
  });
});

describe("the Stripe account", () => {
  const account = (jar: PayingRestaurant["owner"], method = "GET", json?: Json) =>
    request("/api/platform/my-organisation/payments", { method, jar, json });

  it("is one per organisation, also for two clicks at once, and only its owner gets to it", async () => {
    const [org] = await db
      .insert(schema.organisations)
      .values({ name: "Neu", billingEmail: uniqueEmail("neu"), billingStatus: "active", billingExempt: true })
      .returning();
    const [restaurant] = await db.insert(schema.restaurants).values({ slug: `neu-${Date.now()}`, name: "Café Übermut", orgId: org.id, status: "active" }).returning();
    const user = await createUser({ role: "org_owner", orgId: org.id });
    const jar = await login(user.email, user.password);
    await request("/api/platform/impersonate", { method: "POST", jar, json: { restaurantId: restaurant.id } });
    expect((await account(jar)).json<Json>()).toMatchObject({ state: "none" });
    const links = await Promise.all([account(jar, "POST", { action: "setup" }), account(jar, "POST", { action: "setup" })]);
    expect(links.map((l) => l.status)).toEqual([200, 200]);
    expect(new Set(links.map((l) => l.json<Json>().url)).size).toBe(1);
    const [created] = stripe.callsTo("POST", /accounts$/).slice(-1);
    expect(created.params).toMatchObject({
      country: "DE",
      controller: { stripe_dashboard: { type: "express" }, requirement_collection: "stripe", fees: { payer: "account" }, losses: { payments: "stripe" } },
    });

    // Stripe refuses: no account, above all none whose losses are ours, and the next try is a new request.
    await db.update(schema.paymentAccounts).set({ stripeAccountId: null }).where(eq(schema.paymentAccounts.orgId, org.id));
    await db.update(schema.paymentAccounts).set({ idempotencyKey: crypto.randomUUID() }).where(eq(schema.paymentAccounts.orgId, org.id));
    const before = stripe.list("account").length;
    stripe.refuse = { path: /accounts$/, status: 400, error: { type: "invalid_request_error", code: "parameter_invalid", message: "no" } };
    expect((await account(jar, "POST", { action: "setup" })).json<Json>().code).toBe("ACCOUNT_REFUSED");
    expect(stripe.list("account")).toHaveLength(before);
    stripe.refuse = null;
    expect((await account(jar, "POST", { action: "setup" })).status).toBe(200);

    const local = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    expect((await account(await login(local.email, local.password))).status).toBe(403);
  });

  it("cannot be disconnected while cards or deposits are open", async () => {
    const home = await payingRestaurant(stripe, "deposit");
    const booking = await paid(await book(home));
    const refused = await account(home.owner, "DELETE");
    expect([refused.status, refused.json<Json>().code]).toEqual([409, "PAYMENTS_OPEN"]);
    await patch(home, booking.id, { status: "cancelled" });
    await until(() => refunds(booking.paymentId), (r) => r[0]?.state === "succeeded");
    expect((await account(home.owner, "DELETE")).status).toBe(200);
    expect((await account(home.owner)).json<Json>()).toMatchObject({ state: "none" });
    const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, home.restaurant.id));
    expect(row.guaranteeMode).toBe("off");
  });

  it("tells the owner when Stripe stops it, once, and an old event does not bring it back", async () => {
    const home = await payingRestaurant(stripe, "card");
    const before = stripe.event("account.updated", stripe.get(home.stripeAccount), { created: Math.floor(Date.now() / 1000) - 60 });
    const stopped = stripe.completeAccount(home.stripeAccount, { charges_enabled: false, capabilities: { card_payments: "inactive" } });
    await deliver(stripe.event("account.updated", stopped, { created: Math.floor(Date.now() / 1000) + 5 }));
    await deliver(before);
    const [org] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, home.orgId));
    await waitForMail({ to: org.billingEmail });
    const page = (await request(`/api/booking/${home.restaurant.slug}`)).json<Json>();
    expect(page.guarantee).toBeNull();
  });
});
