/**
 * Around the money of a voucher (lib/vouchers): who may move it to somebody
 * else, what leaves the house, what happens when a restaurant moves or
 * closes, and withdrawing from the purchase.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { vouchersInMenu } from "@/lib/permissions/navigation";
import { rolePermissions } from "@/lib/permissions/roles";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createBookableRestaurant, createUser } from "../helpers/fixtures";
import { payingRestaurant, type Json, type PayingRestaurant } from "../helpers/guest-payments";
import { request, type CookieJar } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";
import { addMember, createOrganisation } from "../helpers/roles";

const { deliverDue } = await import("@/lib/vouchers/mail");
const { queueVoucherMail } = await import("@/lib/events/mail/guest-queue");
const { giveUp } = await import("@/lib/events/mail/guest-drain");
const { loadRestaurantExport } = await import("@/lib/export/restaurant-export");
const { forgetGuest } = await import("@/lib/vouchers/people");
const { voucherUse } = await import("@/lib/vouchers/settings");
const { pastRetention, retentionCutoff } = await import("@/lib/guests/retention");

const { auditLog, guestMailOutbox, restaurantMailOutbox, vouchers, voucherSettings, voucherWithdrawals } = schema;
const A = "/api/admin/vouchers";
let stripe: FakeConnect;
let home: PayingRestaurant;
let owner: CookieJar;
let host: CookieJar;
let admin: CookieJar;

async function person(role: "restaurant_owner" | "host" | "service", restaurantId: string, orgId: string) {
  const user = await createUser({ role: "viewer", orgId });
  await addMember(user.user.id, restaurantId, role);
  return login(user.email, user.password);
}

beforeAll(async () => {
  await resetDb();
  stripe = await startFakeConnect();
  home = await payingRestaurant(stripe, "card");
  await db.insert(voucherSettings).values({ restaurantId: home.restaurant.id, enabled: true });
  owner = await person("restaurant_owner", home.restaurant.id, home.orgId);
  host = await person("host", home.restaurant.id, home.orgId);
  const platform = await createUser({ role: "platform_admin" });
  admin = await login(platform.email, platform.password);
}, 120_000);
afterAll(() => stripe?.close());

async function sold(jar: CookieJar, value: number, json: Json = {}): Promise<Json> {
  const res = await request(A, { jar, json: { value, paidWith: "cash", actionId: crypto.randomUUID(), ...json } });
  expect(res.status, res.body).toBe(201);
  return res.json<Json>();
}
const send = (id: string, jar: CookieJar, json: Json) => request(`${A}/${id}/send`, { jar, json });
const redeem = (jar: CookieJar, code: string, bill: number) => request(`${A}/redeem`, { jar, json: { code, bill, actionId: crypto.randomUUID() } });
const row = async (id: string) => (await db.select().from(vouchers).where(eq(vouchers.id, id)))[0];
const mails = async (id: string, kind: string) => db.select().from(guestMailOutbox).where(and(eq(guestMailOutbox.entityId, id), eq(guestMailOutbox.kind, kind)));
const detail = async (id: string) => (await request(`${A}/${id}`, { jar: owner })).json<Json>();

/** A restaurant in an organisation of its own that sells over the counter. */
async function house(name: string) {
  const org = await createOrganisation(name);
  const { restaurant } = await createBookableRestaurant({ orgId: org.id });
  await db.insert(voucherSettings).values({ restaurantId: restaurant.id, enabled: true });
  return { org, restaurant, jar: await person("restaurant_owner", restaurant.id, org.id) };
}

async function bought(json: Json = {}): Promise<{ id: string; code: string; email: string }> {
  const email = uniqueEmail("kauft");
  const res = await request(`/api/booking/${home.restaurant.slug}/vouchers`, { json: { value: 5000, email, ...json } });
  expect(res.status, res.body).toBe(201);
  const { token } = res.json<Json>().payment;
  const [payment] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.id, token.split(".")[0]));
  const [attempt] = await db.select().from(schema.paymentAttempts).where(eq(schema.paymentAttempts.paymentId, payment.id));
  stripe.guestPays(attempt.stripeIntentId!);
  await request(`/api/booking/${home.restaurant.slug}/payment?token=${encodeURIComponent(token)}`);
  const voucher = await row(payment.subjectId);
  expect(voucher.status).toBe("active");
  return { id: voucher.id, code: voucher.code, email };
}

describe("who may move the money on it", () => {
  it("a new code or another address takes a manager, the old address hears of it, and the log names both and each print", async () => {
    const buyer = uniqueEmail("kaeufer");
    const { id, code } = await sold(owner, 5000, { buyerEmail: buyer });
    const own = uniqueEmail("host");
    for (const json of [{ email: own, newCode: true }, { email: own }, { email: "", newCode: true }]) {
      expect((await send(id, host, json)).json<Json>().code).toBe("VOUCHER_MANAGER_ONLY");
    }
    expect(await row(id)).toMatchObject({ code: code.replaceAll("-", ""), buyerEmail: buyer });
    expect((await send(id, host, { email: buyer })).status).toBe(200);

    expect((await send(id, owner, { email: own, newCode: true })).status).toBe(200);
    expect((await waitForMail({ to: buyer, subject: "wurde geändert" })).subject).toContain("Gutschein");
    expect((await request(`${A}/${id}/pdf`, { jar: host })).status).toBe(200);
    const log = (await db.select().from(auditLog).where(eq(auditLog.entityId, id))).map((e) => e.action);
    expect(log).toEqual(expect.arrayContaining(["voucher.code_replaced", "voucher.address_changed", "voucher.printed"]));
  });

  it("the export of the restaurant has no whole code, not even an old one", async () => {
    const { id, code } = await sold(owner, 5000);
    const next = (await send(id, owner, { email: "", newCode: true })).json<Json>().code;
    const all = JSON.stringify((await loadRestaurantExport(home.restaurant.id))!.vouchers);
    expect(all).toContain(next.slice(-4));
    for (const whole of [code, next]) expect(all).not.toContain(whole.replaceAll("-", ""));
  });
});

describe("the restaurant changes", () => {
  it("it does not move to another organisation while its vouchers hold money", async () => {
    const { restaurant, jar } = await house("Zieht um");
    const { code } = await sold(jar, 5000);
    const target = await createOrganisation("Neue Heimat");
    const move = () => request(`/api/platform/restaurants/${restaurant.id}`, { method: "PUT", jar: admin, json: { orgId: target.id } });
    const refused = await move();
    expect(refused.status, refused.body).toBe(409);
    expect(refused.json<Json>()).toMatchObject({ code: "VOUCHERS_HOLD_MONEY", error: expect.stringContaining("50") });
    expect((await redeem(jar, code, 5000)).status).toBe(200);
    expect((await move()).status).toBe(200);
  });

  it("archived it gives no voucher away, says so once, pays out, and delivers when it opens again", async () => {
    const { restaurant, jar } = await house("Macht Pause");
    const buyerEmail = uniqueEmail("schenkt");
    const { id } = await sold(jar, 5000, { buyerEmail });
    await db.update(vouchers).set({ deliverTo: uniqueEmail("erna"), deliverOn: addDaysStr(todayStr(), -1) }).where(eq(vouchers.id, id));
    const status = (to: "archived" | "active") => db.update(schema.restaurants).set({ status: to }).where(eq(schema.restaurants.id, restaurant.id));
    const impact = await request(`/api/platform/restaurants/${restaurant.id}/archive`, { jar: admin });
    expect(impact.json<Json>().impact).toMatchObject({ openVouchers: 5000, vouchersCountElsewhere: false });
    await status("archived");
    await deliverDue();
    await deliverDue();
    expect([(await mails(id, "voucher.gift")).length, (await mails(id, "voucher.waiting")).length]).toEqual([0, 1]);
    const out = await request(`${A}/${id}/pay-out`, { jar, json: { amount: 2000, balance: 5000 } });
    expect(out.status, out.body).toBe(200);
    await status("active");
    await deliverDue();
    expect((await mails(id, "voucher.gift")).length).toBe(1);
  });

  it("an organisation with money on vouchers of the counter is not deleted", async () => {
    const { org, jar } = await house("Schließt ganz");
    await sold(jar, 5000);
    const res = await request(`/api/platform/organisations/${org.id}`, { method: "DELETE", jar: admin, json: { confirmName: "Schließt ganz" } });
    expect(res.json<Json>().code).toBe("ORGANISATION_HAS_VOUCHERS");
  });
});

it("the menu keeps vouchers while guests hold money on them, also when the sale is over, and has none before it began", async () => {
  const org = await createOrganisation("Verkauft bald");
  const { restaurant } = await createBookableRestaurant({ orgId: org.id });
  const jar = await person("restaurant_owner", restaurant.id, org.id);
  const shown = async () => {
    const use = await voucherUse(restaurant);
    return (["service", "restaurant_owner"] as const).map((role) => vouchersInMenu(use, [...rolePermissions(role)]));
  };
  const sale = (enabled: boolean) => request("/api/admin/settings/vouchers", { method: "PUT", jar, json: { enabled, amounts: [5000], minCents: 1000, maxCents: 50000 } });
  expect(await shown()).toEqual([false, false]);
  expect((await sale(true)).status).toBe(200);
  const { code } = await sold(jar, 5000);
  await sale(false);
  expect(await shown()).toEqual([true, true]);
  await redeem(jar, code, 5000);
  expect(await shown()).toEqual([false, true]);
});

describe("names and words", () => {
  it("are taken off, and the voucher counts as before", async () => {
    const { id, code } = await sold(owner, 5000, { buyerEmail: uniqueEmail("vergessen"), recipientName: "Oma Erna", message: "Alles Gute" });
    expect((await request(`${A}/${id}/forget`, { method: "POST", jar: host })).status).toBe(403);
    expect((await request(`${A}/${id}/forget`, { method: "POST", jar: owner })).status).toBe(200);
    expect(await row(id)).toMatchObject({ buyerEmail: null, recipientName: "", message: "" });
    expect((await redeem(host, code, 1000)).status).toBe(200);
  });

  it("of a buyer who is erased go once the person it is for has it", async () => {
    const buyerEmail = uniqueEmail("geloescht");
    const words = { buyerEmail, recipientName: "Oma Erna", message: "Alles Gute" };
    const [given, planned] = [await sold(owner, 5000, words), await sold(owner, 5000, words)];
    await db.update(vouchers).set({ deliverTo: uniqueEmail("erna"), deliverOn: addDaysStr(todayStr(), 5) }).where(eq(vouchers.id, planned.id));
    await db.transaction((tx) => forgetGuest(tx, home.restaurant.id, buyerEmail));
    expect(await row(given.id)).toMatchObject({ buyerEmail: null, recipientName: "", message: "" });
    expect(await row(planned.id)).toMatchObject({ buyerEmail: null, recipientName: "Oma Erna", message: "Alles Gute" });
  });

  it("of the person a gift is for go, and the buyer is told to pass it on", async () => {
    const to = uniqueEmail("erna");
    const { id } = await sold(owner, 5000, { buyerEmail: uniqueEmail("schenkt") });
    await db.update(vouchers).set({ deliverTo: to, deliverOn: addDaysStr(todayStr(), 5) }).where(eq(vouchers.id, id));
    await db.transaction((tx) => forgetGuest(tx, home.restaurant.id, to));
    expect((await row(id)).deliverTo).toBeNull();
    expect(await mails(id, "voucher.unaddressed")).toHaveLength(1);
  });

  it("of a guest nobody has seen for years stay while a gift of theirs has to go out", async () => {
    const buyerEmail = uniqueEmail("lange-her");
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Lange", lastName: "Her", email: buyerEmail, createdAt: new Date("2020-01-01T12:00:00Z") })
      .returning();
    const due = async () => (await db.select({ id: schema.guests.id }).from(schema.guests).where(and(eq(schema.guests.id, guest.id), pastRetention(retentionCutoff())))).length;
    const { id } = await sold(owner, 5000, { buyerEmail });
    const longAgo = new Date("2020-02-01T12:00:00Z");
    await db.update(vouchers).set({ createdAt: longAgo, issuedAt: longAgo, deliverTo: uniqueEmail("erna"), deliverOn: addDaysStr(todayStr(), 5) }).where(eq(vouchers.id, id));
    expect(await due()).toBe(0);
    await db.update(vouchers).set({ deliveredAt: longAgo }).where(eq(vouchers.id, id));
    expect(await due()).toBe(1);
  });

  it("are refused before paying when they cannot be printed", async () => {
    const order = (json: Json) => request(`/api/booking/${home.restaurant.slug}/vouchers`, { json: { value: 5000, email: uniqueEmail("druckt"), ...json } });
    expect((await order({ recipientName: "Олена та Ελένη", message: "Chúc mừng" })).status).toBe(201);
    const refused = await order({ recipientName: "Erna", message: "Frohes Fest 🎄 漢" });
    expect(refused.json<Json>()).toMatchObject({ code: "VOUCHER_LETTERS", params: { letters: "🎄 漢" } });
  });
});

it("a buyer hears of a gift that does not arrive", async () => {
  const { id } = await sold(owner, 5000, { buyerEmail: uniqueEmail("schenkt") });
  await db.update(vouchers).set({ deliverTo: uniqueEmail("falsch"), deliverOn: todayStr(), deliveredAt: new Date() }).where(eq(vouchers.id, id));
  expect((await detail(id)).gift).toBe("queued");
  // Not due yet, so nobody sends it before the server says no here.
  const later = new Date(Date.now() + 3_600_000);
  await db.transaction(async (tx) => queueVoucherMail(tx, "voucher.gift", await row(id), { now: later }));
  const [mail] = await mails(id, "voucher.gift");
  await giveUp(mail, undefined, { status: "failed", reason: "refused", error: null }, new Date());
  expect((await detail(id)).gift).toBe("failed");
  expect(await mails(id, "voucher.undelivered")).toHaveLength(1);
});

describe("withdrawing from the purchase", () => {
  const declare = (json: Json) => request(`/api/booking/${home.restaurant.slug}/voucher-withdrawal`, { json });

  it("is kept with its moment, confirmed by mail, told to the owner, and the money goes back in one step", async () => {
    const { id, code, email } = await bought();
    const from = uniqueEmail("widerruft");
    const res = await declare({ name: "Anna Käufer", contract: `Gutschein ${code} von gestern`, email: from });
    expect(res.status, res.body).toBe(201);
    const [kept] = await db.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.email, from));
    expect(kept).toMatchObject({ voucherId: id, contract: `Gutschein …${code.slice(-4)} von gestern` });
    expect(kept.receivedAt.toISOString()).toBe(res.json<Json>().receivedAt);
    await waitForMail({ to: from, subject: "Eingang Ihres Widerrufs" });
    expect(await db.select().from(restaurantMailOutbox).where(and(eq(restaurantMailOutbox.kind, "payment.withdrawal"), eq(restaurantMailOutbox.entityId, kept.declarationId!)))).toHaveLength(1);

    const { returnable, withdrawal, payment } = await detail(id);
    expect(returnable).toBe(true);
    expect(withdrawal).toMatchObject({ name: "Anna Käufer", email: from, own: false });
    expect((await request(`/api/admin/payments/${payment.id}/refund`, { jar: owner, json: { amount: 5000, refunded: 0, reason: "Widerruf" } })).status).toBe(200);
    expect(await detail(id)).toMatchObject({ returnable: false, balance: 0 });
    await waitForMail({ to: email, subject: "Erstattung" });
  });

  it("says nothing about whether there is such a voucher, and one that was used does not go back in one step", async () => {
    const { id, code } = await bought();
    const unknown = await declare({ name: "Anna", contract: "2222-2222-2222", email: uniqueEmail("raet") });
    expect([unknown.status, Object.keys(unknown.json<Json>())]).toEqual([201, ["receivedAt", "mailed"]]);
    expect((await detail(id)).returnable).toBe(true);
    await redeem(host, code, 1000);
    expect((await detail(id)).returnable).toBe(false);
  });

  it("with another address the buyer hears of it, and staff clear it once they have dealt with it", async () => {
    const { id, code, email } = await bought();
    await declare({ name: "Fremd", contract: code, email: uniqueEmail("fremd") });
    await waitForMail({ to: email, subject: "Widerruf zu Ihrem Gutschein" });
    const till = async () => (await request(`${A}/lookup`, { jar: host, json: { code } })).json<Json>().withdrawn;
    expect(await till()).toBe(true);
    expect((await request(`${A}/${id}/withdrawal-done`, { method: "POST", jar: host })).status).toBe(403);
    expect((await request(`${A}/${id}/withdrawal-done`, { method: "POST", jar: owner })).status).toBe(200);
    expect([await till(), (await detail(id)).withdrawal]).toEqual([false, null]);
  });

  it("every code in it is shortened and marks its voucher, and other words stay as they were written", async () => {
    const [first, second] = [await bought(), await bought()];
    const from = uniqueEmail("zwei");
    const said = (a: string, b: string) => `fuer Anna Berg ${a} und ${b}, 50 Euro`;
    expect((await declare({ name: "Anna", contract: said(first.code, second.code.toLowerCase()), email: from })).status).toBe(201);
    const kept = await db.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.email, from));
    expect(kept.map((w) => w.voucherId).sort()).toEqual([first.id, second.id].sort());
    for (const w of kept) expect(w.contract).toBe(said(`…${first.code.slice(-4)}`, `…${second.code.slice(-4)}`));
    // Words that only look like a code: the address finds the voucher.
    await declare({ name: "Anna", contract: "Gutschein fuer Anna Berg", email: first.email });
    const [byAddress] = await db.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.email, first.email));
    expect(byAddress).toMatchObject({ voucherId: first.id, contract: "Gutschein fuer Anna Berg" });
  });

  it("is kept and told to the owner however many came before, only the mail stays away", async () => {
    const from = uniqueEmail("viele");
    const answers = [];
    for (let i = 0; i < 6; i++) answers.push((await declare({ name: "Anna", contract: `Kauf ${i}`, email: from })).json<Json>().mailed);
    expect(answers).toEqual([true, true, true, true, true, false]);
    const kept = await db.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.email, from));
    expect(kept.filter((w) => w.mailHeld).map((w) => w.contract)).toEqual(["Kauf 5"]);
    const [held] = kept.filter((w) => w.mailHeld);
    expect(await db.select().from(restaurantMailOutbox).where(eq(restaurantMailOutbox.entityId, held.declarationId!))).toHaveLength(1);
    expect(await mails(held.declarationId!, "voucher.withdrawal")).toHaveLength(0);
  });

  it("the gift waits while the buyer wants the money back", async () => {
    const { id, code, email } = await bought({ deliver: { to: uniqueEmail("erna"), on: addDaysStr(todayStr(), 3) } });
    await declare({ name: "Anna", contract: code, email });
    await db.update(vouchers).set({ deliverOn: addDaysStr(todayStr(), -1) }).where(eq(vouchers.id, id));
    await deliverDue();
    expect(await mails(id, "voucher.gift")).toHaveLength(0);
    await request(`${A}/${id}/withdrawal-done`, { method: "POST", jar: owner });
    await deliverDue();
    expect(await mails(id, "voucher.gift")).toHaveLength(1);
  });
});
