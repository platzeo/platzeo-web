/**
 * Gift vouchers (lib/vouchers): that nobody spends more than is on one,
 * whatever happens at the same moment, and that it follows its money.
 *
 * Stripe is the stand-in of tests/helpers/fake-stripe-connect.ts.
 */
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { showCode } from "@/lib/vouchers/code";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createBookableRestaurant, createUser } from "../helpers/fixtures";
import { attempts, payingRestaurant, payments, refunds, until, type Json, type PayingRestaurant } from "../helpers/guest-payments";
import { request, type CookieJar } from "../helpers/http";
import { mailsTo, waitForMail } from "../helpers/mailpit";
import { addMember } from "../helpers/roles";

const { deliverDue, sheetOf } = await import("@/lib/vouchers/mail");
const { forgetOldVouchers } = await import("@/lib/vouchers/people");

const { vouchers, voucherEntries, voucherSettings } = schema;
const A = "/api/admin/vouchers";
let stripe: FakeConnect;
let home: PayingRestaurant;
/** People who work there: the money is not for somebody who is only visiting. */
let owner: CookieJar;
let waiter: CookieJar;

async function person(role: "restaurant_owner" | "service", restaurantId: string, orgId: string) {
  const user = await createUser({ role: "viewer", orgId });
  await addMember(user.user.id, restaurantId, role);
  return login(user.email, user.password);
}

beforeAll(async () => {
  await resetDb();
  stripe = await startFakeConnect();
  home = await payingRestaurant(stripe, "card");
  owner = await person("restaurant_owner", home.restaurant.id, home.orgId);
  waiter = await person("service", home.restaurant.id, home.orgId);
  const on = await request("/api/admin/settings/vouchers", { method: "PUT", jar: owner, json: { enabled: true, amounts: [2500, 5000, 10000], minCents: 1000, maxCents: 50000 } });
  expect(on.status, on.body).toBe(200);
}, 120_000);
afterAll(() => stripe?.close());

async function sold(value: number, json: Json = {}): Promise<Json> {
  const res = await request(A, { jar: owner, json: { value, paidWith: "cash", actionId: crypto.randomUUID(), ...json } });
  expect(res.status, res.body).toBe(201);
  return res.json<Json>();
}
const redeem = (code: string, bill: number, json: Json = {}, jar = waiter) => request(`${A}/redeem`, { jar, json: { code, bill, actionId: crypto.randomUUID(), ...json } });
const undo = (entry: number, jar = waiter) => request(`${A}/redeem`, { method: "DELETE", jar, json: { entry } });
const entries = (id: string) => db.select().from(voucherEntries).where(eq(voucherEntries.voucherId, id)).orderBy(asc(voucherEntries.seq));
const balance = async (id: string) => (await entries(id)).at(-1)?.balance ?? 0;
const kinds = async (id: string) => (await entries(id)).map((e) => [e.kind, e.amount]);
const event = async (type: string, object: Json) => expect((await payments.webhook.handleConnectWebhook(stripe.signed(stripe.event(type, object)))).status).toBe(200);

type Bought = { id: string; paymentId: string; intent: string; email: string; token: string; code: string };
async function ordered(value: number, json: Json = {}): Promise<Bought> {
  const email = uniqueEmail("schenkt");
  const res = await request(`/api/booking/${home.restaurant.slug}/vouchers`, { json: { value, email, ...json } });
  expect(res.status, res.body).toBe(201);
  const { payment } = res.json<Json>();
  expect(payment).toMatchObject({ state: "open", amount: value, voucher: { code: null } });
  const paymentId = payment.token.split(".")[0];
  const [row] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.id, paymentId));
  const [voucher] = await db.select().from(vouchers).where(eq(vouchers.id, row.subjectId));
  return { id: voucher.id, paymentId, intent: (await attempts(paymentId))[0].stripeIntentId!, email, token: payment.token, code: voucher.code };
}
/** The guest pays, and the page asks how it stands. */
async function pays(one: Bought) {
  stripe.guestPays(one.intent);
  const view = await request(`/api/booking/${home.restaurant.slug}/payment?token=${encodeURIComponent(one.token)}`);
  expect(view.json<Json>()).toMatchObject({ state: "done", voucher: { code: showCode(one.code) } });
}
async function bought(value: number, json: Json = {}): Promise<Bought> {
  const one = await ordered(value, json);
  await pays(one);
  return one;
}
const refund = (one: Bought, amount: number, refunded = 0) => request(`/api/admin/payments/${one.paymentId}/refund`, { jar: owner, json: { amount, refunded } });

describe("redeeming", () => {
  it("ten people at once never take more than is on it, and every amount taken is an entry", async () => {
    const { id, code } = await sold(10000);
    const answers = await Promise.all(Array.from({ length: 10 }, () => redeem(code, 3000)));
    const taken = answers.filter((a) => a.status === 200).map((a) => a.json<Json>());
    expect(taken.map((t) => t.redeemed).sort((a, b) => a - b)).toEqual([1000, 3000, 3000, 3000]);
    expect(taken.find((t) => t.redeemed === 1000)).toMatchObject({ balance: 0, open: 2000 });
    expect(answers.filter((a) => a.status !== 200).map((a) => a.json<Json>().code)).toEqual(Array(6).fill("VOUCHER_EMPTY"));
    expect((await entries(id)).map((e) => e.balance)).toEqual([10000, 7000, 4000, 1000, 0]);
  });

  it("a second tap is the same redemption, and a second press sells no second voucher", async () => {
    const actionId = crypto.randomUUID();
    const twice = await Promise.all([1, 2].map(() => request(A, { jar: owner, json: { value: 5000, paidWith: "card", actionId } })));
    const [first, second] = twice.map((r) => r.json<Json>());
    expect(second.id).toBe(first.id);
    const tap = { actionId: crypto.randomUUID() };
    const taps = await Promise.all([1, 2, 3].map(() => redeem(first.code, 2000, tap)));
    expect(taps.map((t) => t.json<Json>().balance)).toEqual([3000, 3000, 3000]);
    expect(await kinds(first.id)).toEqual([["issue", 5000], ["redeem", -2000]]);
  });

  it("is taken back once, and only on the same day", async () => {
    const { id, code } = await sold(5000);
    const { entry } = (await redeem(code, 5000)).json<Json>();
    expect((await Promise.all([undo(entry), undo(entry)])).map((r) => r.json<Json>().balance)).toEqual([5000, 5000]);
    const [old] = await db
      .insert(voucherEntries)
      .values({ voucherId: id, kind: "redeem", amount: -1000, createdAt: new Date(Date.now() - 86_400_000) })
      .returning();
    expect((await undo(old.seq)).json<Json>().code).toBe("VOUCHER_UNDO_TOO_LATE");
    expect(await kinds(id)).toEqual([["issue", 5000], ["redeem", -5000], ["undo", 5000], ["redeem", -1000]]);
  });

  it("works in every restaurant of the organisation and in no other", async () => {
    const { id, code } = await sold(5000);
    const { restaurant: sister } = await createBookableRestaurant({ orgId: home.orgId });
    const { restaurant: stranger } = await createBookableRestaurant();
    expect((await redeem(code, 1000, {}, await person("service", sister.id, home.orgId))).status).toBe(200);
    expect((await redeem(code, 1000, {}, await person("service", stranger.id, home.orgId))).status).toBe(404);
    expect(await balance(id)).toBe(4000);
  });

  it("takes an expired one only when the restaurant says so", async () => {
    const { id, code } = await sold(5000);
    await db.update(vouchers).set({ validUntil: addDaysStr(todayStr(), -1) }).where(eq(vouchers.id, id));
    expect((await redeem(code, 1000)).json<Json>().code).toBe("VOUCHER_EXPIRED");
    expect((await redeem(code, 1000, { acceptExpired: true })).status).toBe(200);
  });

  it("a lost code ends when it is replaced, with the money still there", async () => {
    const { id, code } = await sold(5000);
    const next = (await request(`${A}/${id}/send`, { jar: owner, json: { email: "", newCode: true } })).json<Json>().code;
    expect((await redeem(code, 1000)).json<Json>().code).toBe("VOUCHER_REPLACED");
    expect((await redeem(next, 1000)).json<Json>().balance).toBe(4000);
  });

  it("nobody can try codes", async () => {
    const jar = await person("service", home.restaurant.id, home.orgId);
    const tries = [];
    for (let i = 0; i < 61; i++) tries.push((await request(`${A}/lookup`, { jar, json: { code: "2222-2222-2222" } })).status);
    expect(tries).toEqual([...Array(60).fill(404), 429]);
  });
});

describe("the entries", () => {
  it("are neither changed nor deleted, and the database refuses one that is too much", async () => {
    const { id } = await sold(5000);
    const [issue] = await entries(id);
    await expect(db.update(voucherEntries).set({ amount: 9000 }).where(eq(voucherEntries.seq, issue.seq))).rejects.toThrow();
    await expect(db.delete(voucherEntries).where(eq(voucherEntries.seq, issue.seq))).rejects.toThrow();
    await expect(db.insert(voucherEntries).values({ voucherId: id, kind: "redeem", amount: -5001 })).rejects.toThrow();
    await expect(db.insert(voucherEntries).values({ voucherId: id, kind: "refund", amount: 1 })).rejects.toThrow();
    expect(await kinds(id)).toEqual([["issue", 5000]]);
  });

  it("say what was open on a day, and the list has every movement", async () => {
    const { restaurant } = await createBookableRestaurant({ orgId: home.orgId });
    const jar = await person("restaurant_owner", restaurant.id, home.orgId);
    const yesterday = addDaysStr(todayStr(), -1);
    const [row] = await db
      .insert(vouchers)
      .values({ orgId: home.orgId, restaurantId: restaurant.id, code: "BCDFGHJKLMNP", value: 8000, status: "active", soldBy: "counter", paidWith: "cash", issuedAt: new Date(Date.now() - 86_400_000), validUntil: "2099-12-31" })
      .returning();
    await db.insert(voucherEntries).values({ voucherId: row.id, kind: "issue", amount: 8000, restaurantId: restaurant.id, createdAt: new Date(Date.now() - 86_400_000) });
    await db.insert(voucherEntries).values({ voucherId: row.id, kind: "redeem", amount: -6350, restaurantId: restaurant.id });
    const open = async (day: string) => (await request(`${A}/books?date=${day}`, { jar })).json<Json>().open;
    expect([await open(addDaysStr(yesterday, -1)), await open(yesterday), await open(todayStr())]).toEqual([0, 8000, 1650]);
    const csv = (await request(`${A}/export?from=${yesterday}&to=${todayStr()}`, { jar })).body.trim().split("\r\n");
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain(";Verkauf;80,00;80,00;");
    expect(csv[2]).toContain(";Einlösung;-63,50;16,50;");
    // A code in a list that goes around would be money.
    expect(csv.join()).not.toContain("BCDF");
  });
});

describe("bought online", () => {
  it("has its value once it is paid, and comes as a PDF by mail and on the page", async () => {
    const one = await ordered(5000, { recipientName: "Oma Erna", message: "Lass es dir schmecken" });
    const till = () => request(`${A}/lookup`, { jar: waiter, json: { code: one.code } });
    expect((await till()).status).toBe(404);
    await pays(one);
    expect((await till()).json<Json>()).toMatchObject({ value: 5000, balance: 5000, validUntil: `${Number(todayStr().slice(0, 4)) + 3}-12-31` });
    expect(await kinds(one.id)).toEqual([["issue", 5000]]);
    const mail = await waitForMail({ to: one.email, subject: "Gutschein über" });
    expect(mail.attachments.map((a) => a.type)).toEqual(["application/pdf", "text/plain"]);
    expect(mail.attachments[0].size).toBeGreaterThan(5000);
    const sheet = await request(`/api/booking/${home.restaurant.slug}/voucher?token=${encodeURIComponent(one.token)}`);
    expect(sheet.headers["content-type"]).toBe("application/pdf");
    expect(sheet.buffer.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("says that a small business charges no VAT, and still does when that has changed", async () => {
    const small = (smallBusiness: boolean) => db.update(schema.organisations).set({ smallBusiness }).where(eq(schema.organisations.id, home.orgId));
    await small(true);
    const [online, counter] = [await ordered(5000), await sold(5000)];
    await small(false);
    const view = await request(`/api/booking/${home.restaurant.slug}/payment?token=${encodeURIComponent(online.token)}`);
    expect(view.json<Json>()).toMatchObject({ text: expect.stringContaining("UStG"), ticket: { vat: null } });
    const after = await sold(5000);
    const said = async (id: string) => (await sheetOf((await db.select().from(vouchers).where(eq(vouchers.id, id)))[0])).smallBusiness;
    expect([await said(online.id), await said(counter.id), await said(after.id)]).toEqual([true, true, false]);
  });

  it("is nothing when nobody pays in time", async () => {
    const one = await ordered(5000);
    const past = new Date(Date.now() - 1000);
    await db.update(schema.guestPayments).set({ holdUntil: past, giveUpAt: past }).where(eq(schema.guestPayments.id, one.paymentId));
    await payments.work.workOnPayments();
    expect((await db.select().from(vouchers).where(eq(vouchers.id, one.id)))[0].status).toBe("cancelled");
    expect(await entries(one.id)).toEqual([]);
    expect(await mailsTo(one.email)).toEqual([]);
  });

  it("goes to the other person on the chosen day, once, and not when the money went back", async () => {
    const day = addDaysStr(todayStr(), 3);
    const [to, never] = [uniqueEmail("erna"), uniqueEmail("nie")];
    const gift = await bought(5000, { deliver: { to, on: day } });
    const back = await bought(5000, { deliver: { to: never, on: day } });
    expect((await refund(back, 5000)).status).toBe(200);
    await deliverDue(new Date(`${addDaysStr(day, -1)}T11:00:00Z`));
    expect(await mailsTo(to)).toEqual([]);
    // The day has come, whatever time it is now.
    await db.update(vouchers).set({ deliverOn: addDaysStr(todayStr(), -1) }).where(eq(vouchers.deliverOn, day));
    await Promise.all([deliverDue(), deliverDue()]);
    await waitForMail({ to, subject: "Ein Gutschein für Sie" });
    const queued = async (id: string) => (await db.select().from(schema.guestMailOutbox).where(eq(schema.guestMailOutbox.entityId, id))).filter((m) => m.kind === "voucher.gift").length;
    expect([await queued(gift.id), await queued(back.id)]).toEqual([1, 0]);
  });
});

describe("the money goes back", () => {
  it("leaves the voucher before Stripe is asked, and comes back when it does not get through", async () => {
    const one = await bought(10000);
    await redeem(one.code, 3000);
    // Only what was not spent.
    expect((await refund(one, 7001)).json<Json>().code).toBe("AMOUNT_TOO_HIGH");
    let letGo = () => {};
    stripe.hold = { path: /refunds$/, until: new Promise<void>((resolve) => (letGo = resolve)) };
    const sent = refund(one, 7000);
    await until(() => balance(one.id), (left) => left === 0);
    expect((await redeem(one.code, 100)).json<Json>().code).toBe("VOUCHER_EMPTY");
    letGo();
    stripe.hold = null;
    expect((await sent).status).toBe(200);
    // Days later the guest's bank sends it back.
    const [row] = await refunds(one.paymentId);
    await event("refund.failed", { ...stripe.get(row.stripeRefundId!), status: "failed", failure_reason: "lost_or_stolen_card" });
    expect(await kinds(one.id)).toEqual([["issue", 10000], ["redeem", -3000], ["refund", -7000], ["refund", 7000]]);
    expect((await redeem(one.code, 100)).status).toBe(200);
  });

  it("a refund and a redemption at the same moment never give the same money twice", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => bought(5000)));
    await Promise.all(all.flatMap((one) => [refund(one, 5000), redeem(one.code, 5000)]));
    for (const one of all) {
      const back = (await refunds(one.paymentId)).filter((r) => r.state !== "failed" && r.state !== "canceled").reduce((n, r) => n + r.amount, 0);
      const spent = -(await entries(one.id)).filter((e) => e.kind === "redeem").reduce((n, e) => n + e.amount, 0);
      expect(back + spent).toBe(5000);
      expect(await balance(one.id)).toBe(0);
    }
  });

  it("from Stripe's own pages it takes what is left, and the rest when a redemption is taken back", async () => {
    const one = await bought(5000);
    const { entry } = (await redeem(one.code, 2000)).json<Json>();
    const sent = stripe.add({ id: `re_fake_${one.id.slice(0, 8)}`, object: "refund", account_: home.stripeAccount, amount: 5000, currency: "eur", status: "succeeded", payment_intent: one.intent, metadata: {} });
    await event("refund.created", sent);
    expect(await balance(one.id)).toBe(0);
    expect((await request(`${A}/${one.id}`, { jar: owner })).json<Json>().loss).toBe(2000);
    expect((await undo(entry)).json<Json>().balance).toBe(0);
    expect(await kinds(one.id)).toEqual([["issue", 5000], ["redeem", -2000], ["refund", -3000], ["undo", 2000], ["refund", -2000]]);
    expect((await request(`${A}/${one.id}`, { jar: owner })).json<Json>().loss).toBe(0);
  });

  it("a dispute stops it until the bank has decided: won it counts again, lost the rest is gone", async () => {
    const [won, lost] = [await bought(5000), await bought(5000)];
    await redeem(lost.code, 1000);
    for (const [one, end] of [[won, "won"], [lost, "lost"]] as const) {
      const dispute = stripe.dispute(one.intent);
      await event("charge.dispute.created", dispute);
      expect((await redeem(one.code, 500)).json<Json>().code).toBe("VOUCHER_FROZEN");
      dispute.status = end;
      await event("charge.dispute.closed", dispute);
    }
    expect((await redeem(won.code, 500)).json<Json>().balance).toBe(4500);
    expect(await kinds(lost.id)).toEqual([["issue", 5000], ["redeem", -1000], ["dispute", -4000]]);
    expect((await request(`${A}/${lost.id}`, { jar: owner })).json<Json>().loss).toBe(1000);
  });

  it("over the counter it is paid out there, only by who may, and not twice", async () => {
    const { id, code } = await sold(5000);
    await redeem(code, 1000);
    const out = (jar: CookieJar) => request(`${A}/${id}/pay-out`, { jar, json: { amount: 4000, balance: 4000 } });
    expect((await out(waiter)).status).toBe(403);
    expect((await Promise.all([out(owner), out(owner)])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await kinds(id)).toEqual([["issue", 5000], ["redeem", -1000], ["refund", -4000]]);
  });
});

it("whoever is inside for the platform sees no code and moves no money", async () => {
  const { id, code } = await sold(5000);
  const user = await createUser({ role: "platform_admin" });
  const visitor = await login(user.email, user.password);
  await request("/api/platform/impersonate", { method: "POST", jar: visitor, json: { restaurantId: home.restaurant.id } });
  const seen = await request(`${A}/${id}`, { jar: visitor });
  expect(seen.json<Json>()).toMatchObject({ id, code: `…${code.slice(-4)}` });
  expect((await redeem(code, 1000, {}, visitor)).status).toBe(403);
  expect((await request(`${A}/${id}/pdf`, { jar: visitor })).status).toBe(403);
});

it("names and addresses go when a voucher has expired, its entries stay", async () => {
  const { id } = await sold(5000, { recipientName: "Oma Erna", message: "Alles Gute", buyerEmail: uniqueEmail("alt") });
  await forgetOldVouchers();
  const read = async () => (await db.select().from(vouchers).where(eq(vouchers.id, id)))[0];
  expect(await read()).toMatchObject({ recipientName: "Oma Erna" });
  await db.update(vouchers).set({ validUntil: addDaysStr(todayStr(), -1) }).where(eq(vouchers.id, id));
  await forgetOldVouchers();
  expect(await read()).toMatchObject({ recipientName: "", message: "", buyerEmail: null });
  expect(await balance(id)).toBe(5000);
});

it("nothing is sold online while the switch is off", async () => {
  const other = await payingRestaurant(stripe, "card");
  const buy = () => request(`/api/booking/${other.restaurant.slug}/vouchers`, { json: { value: 5000, email: uniqueEmail("aus") } });
  expect((await buy()).status).toBe(409);
  await db.insert(voucherSettings).values({ restaurantId: other.restaurant.id, enabled: true });
  expect((await buy()).status).toBe(201);
  await until(() => db.select().from(vouchers).where(eq(vouchers.restaurantId, other.restaurant.id)), (rows) => rows.length === 1);
});
