/**
 * Places that are paid for: events, activities, and the tables that need a
 * card after a yes (lib/tickets, lib/payments/after-yes.ts). In all of it a
 * place or money is given away.
 *
 * Stripe is the stand-in of tests/helpers/fake-stripe-connect.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createOwnedRestaurant, createPlatformAdmin } from "../helpers/fixtures";
import { attempts, payingRestaurant, payment, payments, refunds, reservation, until, type Json, type PayingRestaurant } from "../helpers/guest-payments";
import { request } from "../helpers/http";
import { mailLink, waitForMail } from "../helpers/mailpit";

const { ticketCode } = await import("@/lib/tickets/code");
const { callOffEvent } = await import("@/lib/tickets/call-off");
const { applyIntentIn } = await import("@/lib/payments/settle");
const { cancelBookingsAhead } = await import("@/lib/organisation/archive-cancel");

const HOUR = 3_600_000;
const { eventSignups, resourceBookings } = schema;
let stripe: FakeConnect;
let home: PayingRestaurant;
let base: string;
let n = 0;

beforeAll(async () => {
  await resetDb();
  stripe = await startFakeConnect();
  home = await payingRestaurant(stripe, "card", { guaranteeFromPartySize: 2, waitlistEnabled: true });
  base = `/api/booking/${home.restaurant.slug}`;
});
afterAll(() => stripe?.close());

type Event = typeof schema.events.$inferInsert;
/** 45 € a person, in five days, money back until two days before. */
async function event(values: Partial<Event> = {}) {
  const startsAt = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 5 * 24 * HOUR);
  const [row] = await db
    .insert(schema.events)
    .values({
      restaurantId: home.restaurant.id,
      title: "Weinabend",
      slug: `weinabend-${++n}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 4 * HOUR),
      published: true,
      signupEnabled: true,
      signupPriceCents: 4500,
      paymentMode: "online",
      ...values,
    })
    .returning();
  return row;
}

const signUp = (slug: string, json: Json = {}) =>
  request(`${base}/events/${slug}/signup`, {
    json: { firstName: "Greta", lastName: "Wein", email: uniqueEmail("wein"), partySize: 2, browserKey: crypto.randomUUID(), ...json },
  });

type Held = { id: string; paymentId: string; intent: string; email: string };
async function held(slug: string, json: Json = {}): Promise<Held> {
  const email = uniqueEmail("wein");
  const res = await signUp(slug, { email, ...json });
  expect(res.status, res.body).toBe(200);
  const answer = res.json<Json>();
  const paymentId = answer.payment.token.split(".")[0];
  return { id: answer.signup.id, paymentId, intent: (await attempts(paymentId))[0].stripeIntentId!, email };
}
const deliver = async (intentId: string) => {
  const intent = stripe.guestPays(intentId);
  const event = stripe.signed(stripe.event(`${intent.object}.succeeded`, intent));
  expect((await payments.webhook.handleConnectWebhook(event)).status).toBe(200);
};
async function paid(slug: string, json: Json = {}): Promise<Held> {
  const one = await held(slug, json);
  await deliver(one.intent);
  return one;
}
const signup = async (id: string) => (await db.select().from(eventSignups).where(eq(eventSignups.id, id)))[0];
const manage = async (email: string, json: Json) => {
  const mail = await waitForMail({ to: email, subject: "Anmeldung bestätigt" });
  const token = new URL(mailLink(mail, "/manage?event_token=")).searchParams.get("event_token");
  return request(`${base}/manage`, { json: { event_token: token, ...json } });
};
const plain = (text: string) => text.replace(/\u00a0/g, " ");
/** The time to pay is over, and Stripe has not said anything. */
const timeIsUp = async (paymentId: string) => {
  await db
    .update(schema.guestPayments)
    .set({ holdUntil: new Date(Date.now() - 1000), giveUpAt: new Date(Date.now() - 1000) })
    .where(eq(schema.guestPayments.id, paymentId));
  await payments.work.workOnPayments();
};

describe("an event that is paid with the sign-up", () => {
  it("can only be chosen with a Stripe account that works", async () => {
    const without = await createOwnedRestaurant();
    const jar = await login(without.owner.email, without.owner.password);
    const { startsAt, endsAt } = await event();
    const json = { title: "Fest", slug: "fest", startsAt, endsAt, signupEnabled: true, signupPriceCents: 4500, paymentMode: "online" };
    const refused = await request("/api/admin/events", { jar, json });
    expect(refused.status).toBe(400);
    expect(refused.json<Json>().errors).toHaveProperty("paymentMode");
    expect((await request("/api/admin/events", { jar: home.owner, json })).status).toBe(201);
  });

  it("sends the link to pay when the same address signs up again from another browser", async () => {
    const { slug } = await event();
    const one = await held(slug);
    const again = await signUp(slug, { email: one.email });
    expect(again.json<Json>()).toMatchObject({ repeated: true });
    expect(again.json<Json>().payment).toBeUndefined();
    const mail = await waitForMail({ to: one.email, subject: "Anmeldung abschließen" });
    expect(new URL(mailLink(mail, "/pay?token=")).searchParams.get("token")).toContain(one.paymentId);
  });

  it("ends when the restaurant's account takes no payment: one attempt, the place is free, and the guest reads why", async () => {
    const { slug } = await event({ signupCapacity: 2 });
    stripe.refuse = { path: /payment_intents$/, status: 400, error: { type: "invalid_request_error", code: "account_invalid", message: "no" } };
    const refused = (await signUp(slug)).json<Json>();
    stripe.refuse = null;
    expect(refused.payment).toMatchObject({ state: "refused", stripe: null });
    const { token } = refused.payment;
    expect((await request(`${base}/payment?token=${encodeURIComponent(token)}`)).json<Json>().state).toBe("refused");
    expect(await attempts(token.split(".")[0])).toHaveLength(1);
    expect((await signUp(slug)).json<Json>().payment.state).toBe("open");
  });

  it("gives the last place to one of two who pay at the same moment, and the other one the money back", async () => {
    const { slug } = await event({ signupCapacity: 2 });
    const first = await held(slug);
    expect((await signUp(slug)).json<Json>().code).toBe("EVENT_SOLD_OUT");
    // Stripe cannot be asked, so the place goes without its word.
    stripe.down = true;
    await timeIsUp(first.paymentId);
    stripe.down = false;
    await db.update(schema.paymentAccounts).set({ awayUntil: null, awayCount: 0 });
    const second = await held(slug);
    await Promise.all([deliver(first.intent), deliver(second.intent)]);

    expect(await signup(second.id)).toMatchObject({ status: "confirmed", waitingFor: null });
    expect((await signup(first.id)).status).toBe("cancelled");
    await until(() => refunds(first.paymentId), (r) => r[0]?.state === "succeeded");
    expect(await payment(first.paymentId)).toMatchObject({ paid: 9000, refunded: 9000 });
    expect(await payment(second.paymentId)).toMatchObject({ paid: 9000, refunded: 0 });
  });

  it("gives the money back when the guest cancels in time, a part for fewer people, and nothing after the deadline", async () => {
    const { slug, id: eventId } = await event();
    const [early, fewer, late] = [await paid(slug), await paid(slug, { partySize: 3 }), await paid(slug)];
    expect((await manage(early.email, { action: "cancel" })).status).toBe(200);
    expect((await manage(fewer.email, { action: "fewer", partySize: 2 })).status).toBe(200);
    expect(await payment(early.paymentId)).toMatchObject({ refunded: 9000 });
    expect(await payment(fewer.paymentId)).toMatchObject({ paid: 13_500, refunded: 4500 });
    expect(await signup(fewer.id)).toMatchObject({ status: "confirmed", partySize: 2 });
    expect(plain((await waitForMail({ to: fewer.email, subject: "Erstattung von" })).text)).toContain("Sie erhalten 45 €");

    // The deadline the guest accepted and the one of the event are both over.
    const [{ terms }] = await db.select().from(schema.paymentTerms).where(eq(schema.paymentTerms.paymentId, late.paymentId));
    const over = { ...terms, deadline: new Date(Date.now() - HOUR).toISOString() };
    await db.update(schema.paymentTerms).set({ terms: over }).where(eq(schema.paymentTerms.paymentId, late.paymentId));
    await db.update(schema.events).set({ refundHours: 24 * 30 }).where(eq(schema.events.id, eventId));
    expect((await manage(late.email, { action: "cancel" })).status).toBe(200);
    expect(await payment(late.paymentId)).toMatchObject({ status: "paid", refunded: 0 });
    expect((await signup(late.id)).status).toBe("cancelled");
    expect(plain((await waitForMail({ to: late.email, subject: "storniert" })).text)).toContain("Die bezahlten 90 € werden nicht erstattet.");
  });

  it("tells everybody when it is moved, and gives back everything until the new start", async () => {
    const row = await event({ refundHours: 24 * 30 });
    const one = await paid(row.slug);
    const onSite = uniqueEmail("vorort");
    await db.insert(eventSignups).values({ eventId: row.id, firstName: "Olga", lastName: "Ort", email: onSite, phone: "", partySize: 1, status: "confirmed" });
    const [startsAt, endsAt] = [row.startsAt, row.endsAt].map((d) => new Date(d.getTime() + 24 * HOUR).toISOString());
    const moved = await request(`/api/admin/events/${row.id}`, { method: "PUT", jar: home.owner, json: { startsAt, endsAt } });
    expect(moved.json<Json>(), moved.body).toMatchObject({ guestsNotified: 2 });
    await waitForMail({ to: onSite, subject: "Neuer Termin" });
    expect((await waitForMail({ to: one.email, subject: "Neuer Termin" })).text).toContain("alles zurück");
    // By the hours of the event it would be too late.
    expect((await manage(one.email, { action: "cancel" })).status).toBe(200);
    expect(await payment(one.paymentId)).toMatchObject({ refunded: 9000 });
  });

  it("is neither called off nor cancelled by somebody of the platform when guests get money back", async () => {
    const row = await event();
    const one = await paid(row.slug);
    const admin = await createPlatformAdmin();
    const jar = await login(admin.email, admin.password);
    await request("/api/platform/impersonate", { method: "POST", jar, json: { restaurantId: home.restaurant.id } });
    const refused = [
      await request(`/api/admin/events/${row.id}/cancel`, { method: "POST", jar, json: {} }),
      await request(`/api/admin/events/${row.id}/signups/${one.id}`, { method: "PUT", jar, json: { status: "cancelled" } }),
    ];
    expect(refused.map((r) => [r.status, r.json<Json>().code])).toEqual([[403, "NOT_FOR_PLATFORM"], [403, "NOT_FOR_PLATFORM"]]);
    expect((await signup(one.id)).status).toBe("confirmed");
    expect(await payment(one.paymentId)).toMatchObject({ refunded: 0 });
  });

  it("pays everybody back when it is called off, also who pays in the same second", async () => {
    const row = await event();
    const [before, during] = [await paid(row.slug), await held(row.slug)];
    const [off] = await Promise.all([
      callOffEvent(home.restaurant.id, row, { system: "system" }),
      deliver(during.intent),
    ]);
    expect(off).not.toBeNull();
    for (const one of [before, during]) {
      expect((await signup(one.id)).status).toBe("cancelled");
      await until(() => payment(one.paymentId), (p) => p.paid === 9000 && p.refunded === 9000);
    }
    await until(
      async () => (await request(`/api/admin/events/${row.id}/cancel`, { jar: home.owner })).json<Json>(),
      (p) => p.total === 2 && p.done === 2,
    );
    expect((await signUp(row.slug)).status).toBe(404);
    expect(plain((await waitForMail({ to: before.email, subject: "abgesagt" })).text)).toContain("Sie erhalten 90 € zurück");
  });

  it("is not deleted with the money of its guests, and shows it under Zahlungen", async () => {
    const row = await event();
    const one = await paid(row.slug);
    const remove = await request(`/api/admin/events/${row.id}?force=1`, { method: "DELETE", jar: home.owner });
    expect(remove.json<Json>().code).toBe("EVENT_HAS_PAYMENTS");
    const month = todayStr().slice(0, 7);
    const { rows } = (await request(`/api/admin/payments?month=${month}`, { jar: home.owner })).json<Json>();
    expect(rows.find((r: Json) => r.about?.label.includes("Weinabend") && r.amount === 9000)).toMatchObject({ what: "Veranstaltung" });
    const list = (await request(`/api/admin/events/${row.id}/signups`, { jar: home.owner })).json<Json[]>();
    expect(list.find((s) => s.id === one.id)?.payment).toMatchObject({ kind: "ticket", state: "ticket", paid: 9000 });
  });
});

describe("the code at the door", () => {
  const read = (code: string, jar = home.owner) => request("/api/admin/events/check-in", { jar, json: { code } });

  it("lets a party in once, and nobody who has not paid, cancelled or is a guest somewhere else", async () => {
    const soon = new Date(Date.now() + HOUR);
    const { slug } = await event({ startsAt: soon, endsAt: new Date(soon.getTime() + 4 * HOUR) });
    const [one, unpaid] = [await paid(slug), await held(slug)];
    const code = ticketCode(one.id);
    const first = (await read(`https://www.platzeo.de/admin/events/checkin?code=${code}`)).json<Json>();
    expect(first).toMatchObject({ already: null, signup: { partySize: 2, lastName: "Wein" } });
    const { arrivedAt } = await signup(one.id);
    expect((await read(code)).json<Json>().already).toBe(arrivedAt!.toISOString());
    expect((await signup(one.id)).arrivedAt).toEqual(arrivedAt);

    expect((await read(ticketCode(unpaid.id))).json<Json>().code).toBe("TICKET_UNPAID");
    const forged = `${code.slice(0, -2)}${code.endsWith("AA") ? "BB" : "AA"}`;
    expect((await read(forged)).json<Json>().code).toBe("TICKET_UNKNOWN");
    const other = await createOwnedRestaurant();
    expect((await read(code, await login(other.owner.email, other.owner.password))).json<Json>().code).toBe("TICKET_UNKNOWN");
    const later = await paid((await event()).slug);
    expect((await read(ticketCode(later.id))).json<Json>().code).toBe("TICKET_OTHER_DAY");
  });
});

describe("an activity that is paid after the yes", () => {
  async function asked(receiptFirst = false) {
    const [resource] = await db
      .insert(schema.resources)
      .values({
        restaurantId: home.restaurant.id, name: "Kegelbahn", priceMode: "per_hour", priceCents: 3000, paymentMode: "online",
        confirmationMode: "request", minDurationMinutes: 60, maxDurationMinutes: 60, slotIntervalMinutes: 60, maxPartySize: 10,
      })
      .returning();
    const email = uniqueEmail("kegeln");
    const day = addDaysStr(todayStr(), 6);
    const slots = (await request(`${base}/resources/${resource.id}/slots?date=${day}&partySize=4&durationMinutes=60`)).json<Json>().slots;
    const startsAt = slots.find((s: Json) => s.available).startsAt;
    const book = () =>
      request(`${base}/resources/book`, {
        json: {
          resourceId: resource.id, startsAt, endsAt: new Date(Date.parse(startsAt) + HOUR).toISOString(), partySize: 4,
          firstName: "Karla", lastName: "Kegelt", email,
        },
      });
    const res = await book();
    expect(res.status, res.body).toBe(201);
    const { booking, payment: now } = res.json<Json>();
    expect(now).toBeUndefined();
    // Its link is in this mail, which is not sent any more once the restaurant has said yes.
    if (receiptFirst) await waitForMail({ to: email, subject: "Anfrage eingegangen" });
    const yes = await request(`/api/admin/resource-bookings/${booking.id}`, { method: "PATCH", jar: home.owner, json: { status: "confirmed" } });
    expect(yes.json<Json>()).toMatchObject({ status: "pending", waitingFor: "payment" });
    const [row] = await db
      .select()
      .from(schema.guestPayments)
      .where(and(eq(schema.guestPayments.subjectType, "activity"), eq(schema.guestPayments.subjectId, booking.id)));
    return { id: booking.id as string, email, paymentId: row.id, resourceId: resource.id, book };
  }
  const booking = async (id: string) => (await db.select().from(resourceBookings).where(eq(resourceBookings.id, id)))[0];

  it("stands once the guest has paid with the link from the mail", async () => {
    const one = await asked();
    const mail = await waitForMail({ to: one.email, subject: "Zugesagt" });
    const token = new URL(mailLink(mail, "/pay?token=")).searchParams.get("token")!;
    // The attempt begins with the page, not with the mail days before.
    expect(await attempts(one.paymentId)).toEqual([]);
    const view = (await request(`${base}/payment?token=${encodeURIComponent(token)}`)).json<Json>();
    expect(view).toMatchObject({ state: "open", amount: 3000, ticket: { title: "Kegelbahn" } });
    await deliver((await attempts(one.paymentId))[0].stripeIntentId!);
    expect(await booking(one.id)).toMatchObject({ status: "confirmed", waitingFor: null });
    await waitForMail({ to: one.email, subject: "bestätigt" });
  });

  it("can be cancelled while it is not paid, and then as long as the money was promised back, whatever is set since", async () => {
    const [open, done] = [await asked(true), await asked(true)];
    const { guestPayment } = await import("@/lib/payments/booking");
    const { bookingLink } = await import("@/lib/payments/token");
    await guestPayment(bookingLink(await payment(done.paymentId)), home.restaurant.slug);
    await deliver((await attempts(done.paymentId))[0].stripeIntentId!);
    for (const one of [open, done]) {
      await db.update(schema.resources).set({ cancellationHours: 720 }).where(eq(schema.resources.id, one.resourceId));
      const mail = await waitForMail({ to: one.email, subject: "Anfrage eingegangen" });
      const token = new URL(mailLink(mail, "/manage?resource_token=")).searchParams.get("resource_token");
      const cancelled = await request(`${base}/manage`, { json: { resource_token: token, action: "cancel" } });
      expect(cancelled.status, cancelled.body).toBe(200);
      expect((await booking(one.id)).status).toBe("cancelled");
    }
    expect((await payment(open.paymentId)).status).toBe("cancelled");
    expect(await payment(done.paymentId)).toMatchObject({ paid: 3000, refunded: 3000 });
  });

  it("is free again when nobody pays in time, and both sides hear of it", async () => {
    const one = await asked();
    await timeIsUp(one.paymentId);
    expect((await booking(one.id)).status).toBe("cancelled");
    await waitForMail({ to: one.email, subject: "Nicht mehr für Sie reserviert" });
    const told = await db
      .select()
      .from(schema.restaurantMailOutbox)
      .where(and(eq(schema.restaurantMailOutbox.entityId, one.id), eq(schema.restaurantMailOutbox.kind, "booking.unpaid")));
    expect(told).toHaveLength(1);
    expect((await one.book()).status).toBe(201);
  });
});

describe("a table that needs a card after the yes", () => {
  it("of a group: it waits for the card, stands with it, and goes without", async () => {
    await db.insert(schema.tables).values({ restaurantId: home.restaurant.id, name: "Saal", minCapacity: 6, maxCapacity: 30, sortOrder: 9 });
    const ask = async (days: number) => {
      const email = uniqueEmail("gruppe");
      const json = { date: addDaysStr(todayStr(), days), time: "18:00", partySize: 12, firstName: "Gerd", lastName: "Gruppe", email, message: "" };
      const res = await request(`${base}/group-request`, { json });
      expect(res.status, res.body).toBe(201);
      const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.email, email));
      const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.guestId, guest.id));
      const yes = await request(`/api/admin/reservations/${row.id}`, { method: "PATCH", jar: home.owner, json: { status: "confirmed" } });
      expect(yes.json<Json>(), yes.body).toMatchObject({ status: "pending", waitingFor: "payment" });
      const [due] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.subjectId, row.id));
      return { id: row.id, email, paymentId: due.id };
    };
    const [comes, forgets] = [await ask(8), await ask(9)];
    const mail = await waitForMail({ to: comes.email, subject: "Zugesagt" });
    const token = new URL(mailLink(mail, "/pay?token=")).searchParams.get("token")!;
    expect((await request(`${base}/payment?token=${encodeURIComponent(token)}`)).json<Json>()).toMatchObject({ state: "open", kind: "card" });
    await deliver((await attempts(comes.paymentId))[0].stripeIntentId!);
    expect(await reservation(comes.id)).toMatchObject({ status: "confirmed", waitingFor: null });

    await timeIsUp(forgets.paymentId);
    expect((await reservation(forgets.id)).status).toBe("cancelled");
    await waitForMail({ to: forgets.email, subject: "Nicht mehr für Sie reserviert" });
  });

  it("of a guest who comes with more: the terms are read before, the restaurant says yes, and without the card it lapses", async () => {
    const from = (guaranteeFromPartySize: number) =>
      db.update(schema.restaurants).set({ guaranteeFromPartySize }).where(eq(schema.restaurants.id, home.restaurant.id));
    await from(4);
    const raise = async (days: number) => {
      const date = addDaysStr(todayStr(), days);
      const email = uniqueEmail("mehr");
      const [guest] = await db
        .insert(schema.guests)
        .values({ restaurantId: home.restaurant.id, firstName: "Mara", lastName: "Mehr", email, phone: "" })
        .returning();
      const [table] = await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, home.restaurant.id)).orderBy(schema.tables.sortOrder);
      const [{ id }] = await db
        .insert(schema.reservations)
        .values({
          restaurantId: home.restaurant.id, guestId: guest.id, tableId: table.id, date, time: "18:00", durationMinutes: 90,
          partySize: 2, status: "confirmed", source: "online",
        })
        .returning();
      const token = randomBytes(24).toString("base64url");
      await db.insert(schema.reservationManageTokens).values({ reservationId: id, token: createHash("sha256").update(token).digest("hex") });
      const change = (json: Json = {}) =>
        request(`${base}/manage`, { json: { token, action: "change", date, time: "18:00", partySize: 4, ...json } });

      const { reason, terms } = (await change()).json<Json>();
      expect(reason).toBe("payment");
      expect(terms.text).toContain("Heute wird nichts abgebucht.");
      // Whoever has not read them has asked for nothing.
      expect((await change({ asRequest: true })).json<Json>()).toMatchObject({ canRequest: true, terms: { id: terms.id } });
      expect((await change({ asRequest: true, terms: terms.id })).json()).toEqual({ status: "requested" });
      expect(await reservation(id)).toMatchObject({ status: "confirmed", partySize: 2 });
      const yes = await request(`/api/admin/reservations/${id}/change-request`, { jar: home.owner, json: { answer: "accept" } });
      expect(yes.json<Json>(), yes.body).toMatchObject({ status: "accepted", waitingFor: "payment" });
      expect(await reservation(id)).toMatchObject({ status: "pending", waitingFor: "payment", partySize: 4 });
      const [due] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.subjectId, id));
      return { id, email, paymentId: due.id };
    };
    const [comes, forgets] = [await raise(12), await raise(13)];
    await from(2);

    const mail = await waitForMail({ to: comes.email, subject: "Zugesagt" });
    expect(mail.text).toContain("4 Personen");
    const token = new URL(mailLink(mail, "/pay?token=")).searchParams.get("token")!;
    expect((await request(`${base}/payment?token=${encodeURIComponent(token)}`)).json<Json>()).toMatchObject({ state: "open", kind: "card" });
    await deliver((await attempts(comes.paymentId))[0].stripeIntentId!);
    expect(await reservation(comes.id)).toMatchObject({ status: "confirmed", waitingFor: null, partySize: 4 });

    await timeIsUp(forgets.paymentId);
    expect((await reservation(forgets.id)).status).toBe("cancelled");
    await waitForMail({ to: forgets.email, subject: "Nicht mehr für Sie reserviert" });
  });

  it("from the waitlist: it is theirs with the card, and without it they are on the list again", async () => {
    const wait = async (days: number) => {
      const date = addDaysStr(todayStr(), days);
      const email = uniqueEmail("wartet");
      const [entry] = await db
        .insert(schema.waitlistEntries)
        .values({ restaurantId: home.restaurant.id, date, timeFrom: "18:00", timeTo: "18:00", partySize: 2, firstName: "Willi", lastName: "Wartet", email })
        .returning();
      expect((await request(`/api/admin/waitlist/${entry.id}/offer`, { method: "POST", jar: home.owner })).status).toBe(200);
      const mail = await waitForMail({ to: email, subject: "Ein Tisch ist frei geworden" });
      const token = new URL(mailLink(mail, "/manage/waitlist?token=")).searchParams.get("token");
      const accepted = await request(`${base}/waitlist/entry`, { json: { token, action: "accept" } });
      expect(accepted.json<Json>()).toEqual({ status: "paying" });
      const now = async () => (await db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.id, entry.id)))[0];
      const { reservationId } = await now();
      expect(await reservation(reservationId!)).toMatchObject({ status: "pending", waitingFor: "payment" });
      const [due] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.subjectId, reservationId!));
      return { reservationId: reservationId!, paymentId: due.id, now, email, token };
    };
    const [takes, leaves] = [await wait(10), await wait(11)];
    const { guestPayment } = await import("@/lib/payments/booking");
    const { bookingLink } = await import("@/lib/payments/token");
    await guestPayment(bookingLink(await payment(takes.paymentId)), home.restaurant.slug);
    await deliver((await attempts(takes.paymentId))[0].stripeIntentId!);
    expect(await reservation(takes.reservationId)).toMatchObject({ status: "confirmed", offeredUntil: null });
    expect((await takes.now()).status).toBe("booked");

    await timeIsUp(leaves.paymentId);
    expect((await reservation(leaves.reservationId)).status).toBe("cancelled");
    expect(await leaves.now()).toMatchObject({ status: "waiting", reservationId: null });
    await waitForMail({ to: leaves.email, subject: "Der Tisch ist nicht mehr für Sie frei" });
  });
});

// Last, it cancels everything that lies ahead.
describe("a restaurant that is archived", () => {
  it("in the second a guest pays: the guest hears of it and gets the money back", async () => {
    const one = await held((await event()).slug);
    const intent = stripe.guestPays(one.intent);
    let archived: ReturnType<typeof cancelBookingsAhead> | undefined;
    await db.transaction(async (tx) => {
      await applyIntentIn(tx, home.stripeAccount, intent as never, []);
      archived = db.transaction((other) => cancelBookingsAhead(other, { system: "system" }, home.restaurant));
      // It has come to the sign-up that is being paid, and waits for it.
      await until(
        async () => Number((await tx.execute(sql`SELECT count(*) AS n FROM pg_locks WHERE NOT granted`))[0].n),
        (n) => n > 0,
      );
    });
    const { signups } = await archived!;
    expect(signups.map((s) => s.signup.id)).toContain(one.id);
    expect(await payment(one.paymentId)).toMatchObject({ paid: 9000, refunded: 9000 });
    await waitForMail({ to: one.email, subject: "Ihre Anmeldung wurde storniert" });
  });
});
