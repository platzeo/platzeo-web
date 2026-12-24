/**
 * Text messages to guests (lib/sms): whose number they go to, what they cost
 * and when that comes back, that none is sent twice, and the limits.
 *
 * They go to a stand-in for seven.io (tests/helpers/fake-seven.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { testServerEnv } from "../../scripts/test-env.mjs";
import { charge, checkoutSession, event, stripeId } from "../fixtures/stripe/events";
import { login } from "../helpers/auth";
import { billing, createOrg, deliver, notificationsOf, orgRow } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { startFakeSeven } from "../helpers/fake-seven";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

// The worker also runs in this process, as another process of the server.
const server = testServerEnv() as Record<string, string>;
for (const key of Object.keys(server)) if (key === "AUTH_SECRET" || key.startsWith("SEVEN_")) process.env[key] = server[key];
const { drainGuestMail } = await import("@/lib/events/mail/guest-drain");

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TOMORROW = addDaysStr(todayStr(), 1);
let seven: Awaited<ReturnType<typeof startFakeSeven>>;

beforeAll(async () => {
  await resetDb();
  seven = await startFakeSeven();
}, 120_000);
afterAll(() => seven?.close());
beforeEach(() => {
  seven.answers.length = 0;
});

type House = { r: OwnedRestaurant; jar: CookieJar; orgId: string };
async function house(name: string, credits: number, on: Json): Promise<House> {
  const org = await createOrg({ plan: "kette" });
  const r = await createOwnedRestaurant({ name, orgId: org.id, phone: "+49 30 1234567" });
  const jar = await login(r.owner.email, r.owner.password);
  if (credits > 0) await give(org.id, credits);
  const saved = await request("/api/admin/settings/sms", { method: "PUT", jar, json: on });
  expect(saved.status, saved.body).toBe(200);
  return { r, jar, orgId: org.id };
}
const give = (orgId: string, credits: number) =>
  billing.db.transaction((tx) => billing.credits.changeCredits(tx, { orgId, delta: credits, reason: "purchase", unit: "sms" }));

let numbers = 0;
/** A mobile number nobody else has, as typed and as it is sent to. */
function number() {
  const tail = String(23460000 + ++numbers);
  return { typed: `0151 ${tail}`, sent: `49151${tail}` };
}
/** Each on a day of its own, so there is always a table. */
let day = 5;
async function book({ r }: House, extra: Json = {}) {
  const body = { date: addDaysStr(todayStr(), day++), time: "18:30", partySize: 2, firstName: "Anna", lastName: "Becker", email: uniqueEmail("sms"), ...extra };
  const res = await request(`/api/booking/${r.restaurant.slug}/reserve`, { json: body });
  expect(res.status, res.body).toBe(201);
  return { ...body, id: res.json<Json>().id as string };
}
async function cancel({ jar }: House, id: string) {
  const [{ revision }] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
  const res = await request(`/api/admin/reservations/${id}`, { method: "PATCH", jar, json: { status: "cancelled", revision } });
  expect(res.status, res.body).toBe(200);
}

const credits = async (orgId: string) => (await orgRow(orgId)).smsCredits;
const entries = async (orgId: string) =>
  (await db.select().from(schema.creditLedger).where(eq(schema.creditLedger.orgId, orgId)).orderBy(asc(schema.creditLedger.createdAt))).map((e) => e.reason);
const rowOf = async (id: string) =>
  (
    await db
      .select()
      .from(schema.guestMailOutbox)
      .where(and(eq(schema.guestMailOutbox.entityId, id), eq(schema.guestMailOutbox.channel, "sms")))
      .orderBy(asc(schema.guestMailOutbox.id))
  ).at(-1);
/** The row once the worker is through with it: what it became, or why it waits. */
const settled = (id: string, fits: Json) => expect.poll(() => rowOf(id), { timeout: 10_000 }).toMatchObject(fits);
/** The text and its answer are both in. */
const accepted = (id: string) => settled(id, { status: "sent", providerId: expect.any(String) });
const stateOf = async ({ jar }: House, id: string) => (await request(`/api/admin/reservations/${id}/mail`, { jar })).json<Json>().text?.state;

describe("whose number", () => {
  it("the one of the reservation, whoever books with the same address later; a change by staff follows", async () => {
    const h = await house("Salbei", 10, { changes: true });
    const email = uniqueEmail("geteilt");
    const [own, stranger, corrected] = [number(), number(), number()];
    const first = await book(h, { date: TOMORROW, time: "12:00", email, phone: own.typed });
    const second = await book(h, { date: TOMORROW, time: "20:00", email, phone: stranger.typed });
    await cancel(h, first.id);
    await accepted(first.id);
    expect(seven.to(own.sent)).toHaveLength(1);
    expect(seven.to(stranger.sent)).toEqual([]);

    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.email, email));
    const changed = await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: h.jar, json: { phone: corrected.typed } });
    expect(changed.status, changed.body).toBe(200);
    await cancel(h, second.id);
    await accepted(second.id);
    expect(seven.to(corrected.sent)).toHaveLength(1);
    expect(seven.to(stranger.sent)).toEqual([]);
  });

  it("a guest without an e-mail address gets the text alone", async () => {
    const h = await house("Majoran", 5, { changes: true });
    const phone = number();
    const made = await request("/api/admin/reservations", {
      jar: h.jar,
      json: { date: TOMORROW, time: "12:00", partySize: 2, guestFirstName: "Tel", guestLastName: "Efon", guestPhone: phone.typed, source: "phone" },
    });
    expect(made.status, made.body).toBe(201);
    const { id } = made.json<Json>();
    await cancel(h, id);
    await accepted(id);
    expect(seven.to(phone.sent).map((t) => t.text)).toEqual([expect.stringMatching(/^Majoran: .*12:00 Uhr ist storniert\./)]);
  });
});

describe("the credit", () => {
  it("is taken before the text leaves and comes back once when it was not delivered", async () => {
    const h = await house("Rosmarin", 2, { confirmation: true, sender: "Rosmarin" });
    const wrong = await request("/api/admin/settings/sms", { method: "PUT", jar: h.jar, json: { sender: "Sparkasse" } });
    expect(wrong.status).toBe(400);
    const phone = number();
    const booking = await book(h, { phone: phone.typed });
    await waitForMail({ to: booking.email, subject: "Reservierung bestätigt" });
    await accepted(booking.id);
    const [text] = seven.to(phone.sent);
    expect(text).toMatchObject({ from: "Rosmarin", text: expect.stringContaining("18:30 Uhr, 2 Personen") });
    expect(await credits(h.orgId)).toBe(1);
    expect(await stateOf(h, booking.id)).toBe("sent");

    // The short link leads to the reservation.
    const short = new URL(/https?:\S+$/.exec(text.text)![0]);
    const hop = await request(short.pathname, { host: short.host });
    expect(hop.status).toBe(302);
    const found = await request(`/api/booking/${h.r.restaurant.slug}/manage${new URL(hop.headers.location as string).search}`);
    expect(found.status, found.body).toBe(200);

    const old = Math.floor(Date.now() / 1000) - 60;
    expect((await seven.report(text, "NOTDELIVERED", { key: "wrong" })).status).toBe(403);
    expect((await seven.report(text, "NOTDELIVERED", { at: old })).status).toBe(403);
    // Another server with the same account has other texts under these numbers.
    const foreign = text.foreign_id.replace(/-[^-]+$/, "-0123456789abcdefghijkl");
    expect((await seven.report({ ...text, foreign_id: foreign }, "NOTDELIVERED")).json<Json>().status).toBe("ignored");
    expect((await seven.report(text, "TRANSMITTED")).status).toBe(200);
    expect(await credits(h.orgId)).toBe(1);

    const both = await Promise.all([seven.report(text, "NOTDELIVERED"), seven.report(text, "NOTDELIVERED")]);
    expect(both.map((b) => b.json<Json>().status).sort()).toEqual(["ignored", "noted"]);
    await seven.report(text, "DELIVERED");
    expect(await credits(h.orgId)).toBe(2);
    expect(await entries(h.orgId)).toEqual(["purchase", "consume", "release"]);
    expect(await stateOf(h, booking.id)).toBe("failed");
    expect(await auditOf(h.r.restaurant.id, "reservation.sms_failed")).toHaveLength(1);
  });

  it("the last one pays for one text, however many want it; the others are mails, and the owner hears of it once", async () => {
    const h = await house("Kerbel", 1, { confirmation: true });
    const bookings = await Promise.all([1, 2, 3, 4].map(() => book(h, { phone: number().typed })));
    for (const b of bookings) await waitForMail({ to: b.email, subject: "Reservierung bestätigt" });
    await expect
      .poll(async () => (await Promise.all(bookings.map((b) => rowOf(b.id)))).map((row) => row?.reason ?? row?.status).sort(), { timeout: 10_000 })
      .toEqual(["no_credits", "no_credits", "no_credits", "sent"]);
    expect(await credits(h.orgId)).toBe(0);
    await expect.poll(async () => (await notificationsOf(h.orgId)).filter((n) => n.kind === "sms_empty").length).toBe(1);
  });

  it("is held over attempts that never left, and given back for a refused number", async () => {
    const h = await house("Dill", 5, { confirmation: true });
    seven.answers.push("500");
    const waiting = await book(h, { phone: number().typed });
    await settled(waiting.id, { status: "pending", attempts: 1, lastError: "seven.io 500" });
    expect(await credits(h.orgId)).toBe(4);
    await drainGuestMail({ now: new Date(Date.now() + 5 * 60_000) });
    await accepted(waiting.id);
    expect(await credits(h.orgId)).toBe(4);

    seven.answers.push("202");
    const refused = await book(h, { phone: number().typed });
    await settled(refused.id, { status: "failed" });
    expect(await credits(h.orgId)).toBe(4);
    expect(await entries(h.orgId)).toEqual(["purchase", "consume", "consume", "release"]);
  });

  it("belongs to the pack: bought, refunded while a text was out, and nothing new when that text did not arrive", async () => {
    const h = await house("Kresse", 0, { confirmation: true });
    const paymentIntent = stripeId("pi");
    const metadata = { kind: "sms_pack", orgId: h.orgId, quantity: "2" };
    const purchase = event("checkout.session.completed", checkoutSession({ mode: "payment", orgId: h.orgId, paymentIntent, metadata, amountSubtotal: 3000 }));
    await deliver(purchase);
    await deliver(purchase);
    expect(await orgRow(h.orgId)).toMatchObject({ smsCredits: 200, packCredits: 0 });
    const phone = number();
    const booking = await book(h, { phone: phone.typed });
    await accepted(booking.id);
    await deliver(event("charge.refunded", charge({ id: stripeId("ch"), paymentIntent, amount: 3000, amountRefunded: 3000, metadata })));
    expect(await credits(h.orgId)).toBe(0);
    await seven.report(seven.to(phone.sent)[0], "NOTDELIVERED");
    expect(await credits(h.orgId)).toBe(0);
    expect(await entries(h.orgId)).toEqual(["purchase", "consume", "refund", "release", "refund"]);
    expect(await billing.credits.findLedgerMismatches()).toEqual([]);
  });
});

describe("no text twice", () => {
  it("one whose answer got lost counts as sent; its report still gives the credit back", async () => {
    const h = await house("Lavendel", 3, { confirmation: true });
    seven.answers.push("drop");
    const phone = number();
    const booking = await book(h, { phone: phone.typed });
    await settled(booking.id, { status: "sent", providerId: null, lastError: expect.stringContaining("seven.io") });
    for (const minutes of [2, 10, 60]) await drainGuestMail({ now: new Date(Date.now() + minutes * 60_000) });
    expect(seven.to(phone.sent)).toHaveLength(1);
    expect(await credits(h.orgId)).toBe(2);
    await seven.report(seven.to(phone.sent)[0], "EXPIRED");
    expect(await credits(h.orgId)).toBe(3);
  });

  it("a report counts when it comes before the answer, and after the outbox was emptied", async () => {
    const h = await house("Thymian", 5, { confirmation: true });
    seven.answers.push("report:NOTDELIVERED");
    const early = await book(h, { phone: number().typed });
    await settled(early.id, { status: "sent", delivery: "undelivered", providerId: expect.any(String) });
    expect(await credits(h.orgId)).toBe(5);

    const phone = number();
    const late = await book(h, { phone: phone.typed });
    await accepted(late.id);
    expect(await credits(h.orgId)).toBe(4);
    await db.delete(schema.guestMailOutbox).where(eq(schema.guestMailOutbox.entityId, late.id));
    await seven.report(seven.to(phone.sent)[0], "NOTDELIVERED");
    await seven.report(seven.to(phone.sent)[0], "NOTDELIVERED");
    expect(await credits(h.orgId)).toBe(5);
    expect(await auditOf(h.r.restaurant.id, "reservation.sms_failed")).toHaveLength(2);
  });
});

describe("limits", () => {
  it("five texts a day to one number, from all restaurants together", async () => {
    const [one, two] = [await house("Estragon", 10, { confirmation: true }), await house("Oregano", 10, { confirmation: true })];
    const phone = number();
    for (let i = 0; i < 5; i++) await accepted((await book(i < 3 ? one : two, { phone: phone.typed })).id);
    const sixth = await book(two, { phone: phone.typed });
    await settled(sixth.id, { status: "skipped", reason: "limit" });
    await waitForMail({ to: sixth.email, subject: "Reservierung bestätigt" });
    expect(seven.to(phone.sent)).toHaveLength(5);
    expect(await credits(two.orgId)).toBe(8);
  });

  it("two texts a seat and day for a restaurant; the owner hears of it once", async () => {
    // 2 + 4 + 6 seats: 24 texts.
    const h = await house("Koriander", 60, { confirmation: true });
    await billing.db.transaction(async (tx) => {
      for (let i = 1; i <= 23; i++) {
        await billing.credits.changeCredits(tx, { orgId: h.orgId, delta: -1, reason: "consume", unit: "sms", messageId: 9_000_000 + i, restaurantId: h.r.restaurant.id });
      }
    });
    const last = await book(h, { phone: number().typed });
    await accepted(last.id);
    for (let i = 0; i < 2; i++) {
      const above = await book(h, { phone: number().typed });
      await settled(above.id, { status: "skipped", reason: "ceiling" });
      await waitForMail({ to: above.email, subject: "Reservierung bestätigt" });
    }
    expect(await credits(h.orgId)).toBe(36);
    await expect.poll(async () => (await notificationsOf(h.orgId)).filter((n) => n.kind === "sms_limit").length).toBe(1);
  });
});
