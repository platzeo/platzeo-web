/**
 * The loyalty staff API and the guest-facing loyalty routes, for what the
 * full-pass audits found (findings AC-101 to AC-129 in
 * `.full-pass/findings/admin-config.md`, G-24 and G-34 in `guest.md`):
 * what a role without the export permission gets to see of a card, how much
 * one stamp and one redemption may move, limits of rewards, ids that are no
 * ids, refusals that say why, wallet links without wallet credentials, the
 * print view and the public sign-up.
 *
 * The world's programme is a stamp card (10 stamps), switched on.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { mailsTo } from "../helpers/mailpit";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let host: CookieJar;
let foreign: CookieJar;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const post = (jar: CookieJar, path: string, json?: unknown) => request(path, { method: "POST", jar, json });
const patch = (jar: CookieJar, path: string, json: unknown) => request(path, { method: "PATCH", jar, json });
const put = (jar: CookieJar, path: string, json: unknown) => request(path, { method: "PUT", jar, json });

/** A fresh card of A1, issued through the API as the owner. */
async function issue(extra: Json = {}): Promise<{ cardId: string; cardNumber: string; email: string }> {
  const email = uniqueEmail("karte");
  const res = await post(owner, "/api/admin/loyalty/cards", {
    firstName: "Karla",
    lastName: "Karte",
    email,
    phone: "+49 69 5550100",
    sendEmail: false,
    ...extra,
  });
  expect(res.status, res.body).toBe(201);
  const body = res.json<Json>();
  return { cardId: body.cardId, cardNumber: body.cardNumber, email };
}

const qrTokenOf = async (cardId: string) =>
  (await db.select({ t: schema.loyaltyCards.qrToken }).from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, cardId)))[0].t;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  host = await sessionOf(world.members.host);
  foreign = await sessionOf(world.foreignOwner);
}, 120_000);

describe("what a role without the export permission sees of a card (AC-105)", () => {
  it("holds back the QR token, the guest's link and the contact data everywhere", async () => {
    const card = await issue();
    const token = await qrTokenOf(card.cardId);

    const single = await request(`/api/admin/loyalty/cards/${card.cardId}`, { jar: host });
    expect(single.status).toBe(200);
    expect(single.body).not.toContain(token);
    expect(single.body).not.toContain(card.email);
    const view = single.json<Json>();
    expect(view.card.qrToken).toBeNull();
    expect(view.card.cardUrl).toBeNull();
    expect(view.guest).toMatchObject({ firstName: "Karla", email: null, phone: null });

    const scan = await post(host, "/api/admin/loyalty/scan", { qrToken: token });
    expect(scan.status).toBe(200);
    expect(scan.json<Json>().card.id).toBe(card.cardId);
    expect(scan.body).not.toContain(card.email);

    // The answers of the writes never carry the token either.
    const stamp = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1, type: "earn" });
    expect(stamp.status, stamp.body).toBe(200);
    expect(stamp.body).not.toContain(token);
    expect(stamp.json<Json>()).toMatchObject({ stampCount: 1, appliedDelta: 1 });
    const blocked = await patch(host, `/api/admin/loyalty/cards/${card.cardId}`, { status: "blocked" });
    expect(blocked.status).toBe(200);
    expect(blocked.body).not.toContain(token);
  });

  it("gives all of it to a role with the export permission", async () => {
    const card = await issue();
    const token = await qrTokenOf(card.cardId);
    const view = (await request(`/api/admin/loyalty/cards/${card.cardId}`, { jar: owner })).json<Json>();
    expect(view.card.qrToken).toBe(token);
    expect(view.card.cardUrl).toContain(`/loyalty/${card.cardId}`);
    expect(view.guest.email).toBe(card.email);
  });

  it("does not put the token into the answer of issuing a card", async () => {
    const res = await post(owner, "/api/admin/loyalty/cards", {
      firstName: "Tom",
      lastName: "Token",
      email: uniqueEmail("token"),
      sendEmail: false,
    });
    expect(res.status).toBe(201);
    expect(Object.keys(res.json<Json>())).not.toContain("qrToken");
  });
});

describe("looking a card up (AC-102)", () => {
  it("finds it by the printed number, typed in any case and without dashes", async () => {
    const card = await issue();
    for (const code of [card.cardNumber, card.cardNumber.toLowerCase(), card.cardNumber.replace(/-/g, "")]) {
      const res = await post(host, "/api/admin/loyalty/scan", { code });
      expect(res.status, code).toBe(200);
      expect(res.json<Json>().card.cardNumber).toBe(card.cardNumber);
    }
  });

  it("lists what the card can redeem, with a reason when it cannot", async () => {
    const card = await issue();
    const view = (await post(host, "/api/admin/loyalty/scan", { code: card.cardNumber })).json<Json>();
    expect(view.rewards[0]).toMatchObject({ id: null, kind: "main", cost: 10, available: false });
    expect(view.rewards[0].reason).toMatch(/Es fehlen noch 10 Stempel/);
    expect(view.program.visitAmount).toBe(1);
  });

  it("answers 404 for another restaurant's card and for a code nobody has", async () => {
    const card = await issue();
    expect((await post(foreign, "/api/admin/loyalty/scan", { code: card.cardNumber })).status).toBe(404);
    expect((await request(`/api/admin/loyalty/cards/${card.cardId}`, { jar: foreign })).status).toBe(404);
    expect((await post(host, "/api/admin/loyalty/scan", { code: "gibt-es-nicht" })).status).toBe(404);
    expect((await post(host, "/api/admin/loyalty/scan", {})).status).toBe(400);
  });
});

describe("how much one call may move (AC-119, AC-120)", () => {
  it("lets a host credit one visit and nothing more", async () => {
    const card = await issue();
    const many = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 5, type: "earn" });
    expect(many.status).toBe(403);
    expect(many.json<Json>().error).toMatch(/Pro Besuch können Sie 1 Stempel gutschreiben/);
    expect((await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1 })).status).toBe(200);
  });

  it("books more than a visit as a correction for a role that may correct", async () => {
    const card = await issue();
    const res = await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 7, type: "earn" });
    expect(res.status, res.body).toBe(200);
    const [row] = await db
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.cardId, card.cardId));
    expect(row).toMatchObject({ type: "adjust", delta: 7 });
  });

  it("refuses a 'redemption' that is not the price of the reward", async () => {
    const card = await issue();
    await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 9, type: "adjust" });
    const res = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: -2, type: "redeem" });
    expect(res.status).toBe(400);
    expect(res.json<Json>().error).toMatch(/Eine Einlösung kostet 10 Stempel/);
    // The price itself, with too few stamps: refused for that reason.
    const short = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: -10, type: "redeem" });
    expect(short.status).toBe(409);
    expect(short.json<Json>().error).toMatch(/Es fehlt noch 1 Stempel/);
  });

  it("redeems a full card through the adjust route like the staff app does", async () => {
    const card = await issue();
    await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 10, type: "adjust" });
    const res = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: -10, type: "redeem" });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toMatchObject({ stampCount: 0, redeemedCount: 1 });
  });

  it("does not let a correction start the cooldown", async () => {
    await put(owner, "/api/admin/loyalty/program", { earnCooldownMinutes: 60, maxEarnPerDay: 5 });
    try {
      const card = await issue();
      await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 3, type: "adjust" });
      expect((await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1 })).status).toBe(200);
      const second = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1 });
      expect(second.status).toBe(409);
      expect(second.json<Json>().error).toMatch(/gerade erst eine Gutschrift/);
    } finally {
      await put(owner, "/api/admin/loyalty/program", { earnCooldownMinutes: 0, maxEarnPerDay: 1 });
    }
  });

  it("says the limit of a correction and takes whole numbers only", async () => {
    const card = await issue();
    const big = await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 5000, type: "adjust" });
    expect(big.status).toBe(400);
    expect(big.json<Json>().error).toMatch(/höchstens 1\.000 Stempel pro Korrektur/);
    const fraction = await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 2.7 });
    expect(fraction.status).toBe(400);
    expect(fraction.json<Json>().error).toMatch(/ganze Zahl/);
  });
});

describe("rewards (AC-107, AC-109, AC-110, AC-122)", () => {
  it("answers a duplicate coupon code with 409 and lets two rewards go without a code", async () => {
    const first = await post(owner, "/api/admin/loyalty/rewards", { title: "Herbst", kind: "coupon", couponCode: "HERBST26" });
    expect(first.status).toBe(201);
    const dup = await post(owner, "/api/admin/loyalty/rewards", { title: "Herbst 2", kind: "coupon", couponCode: "herbst26" });
    expect(dup.status).toBe(409);
    expect(dup.json<Json>()).toMatchObject({ errors: { couponCode: "Dieser Gutschein-Code ist bereits vergeben." } });
    const renamed = await patch(owner, `/api/admin/loyalty/rewards/${world.a1.reward.id}`, { couponCode: "HERBST26" });
    expect(renamed.status).toBe(409);
    for (const title of ["Ohne Code 1", "Ohne Code 2"]) {
      const res = await post(owner, "/api/admin/loyalty/rewards", { title, kind: "coupon", couponCode: "" });
      expect(res.status).toBe(201);
      expect(res.json<Json>().couponCode).toBeNull();
    }
  });

  it("refuses more than 100 % and an end before the start", async () => {
    const percent = await post(owner, "/api/admin/loyalty/rewards", {
      title: "Zu viel",
      kind: "coupon",
      couponType: "percent",
      couponValue: 150,
    });
    expect(percent.status).toBe(400);
    expect(percent.json<Json>().errors.couponValue).toMatch(/100 %/);
    const dates = await post(owner, "/api/admin/loyalty/rewards", {
      title: "Verkehrt",
      validFrom: "2026-12-01T10:00:00.000Z",
      validUntil: "2026-11-01T10:00:00.000Z",
    });
    expect(dates.status).toBe(400);
    expect(dates.json<Json>().errors.validUntil).toBeTruthy();
  });

  it("keeps the limits of a reward when it is renamed", async () => {
    const reward = (
      await post(owner, "/api/admin/loyalty/rewards", {
        title: "Hafenrundfahrt",
        kind: "points_cost",
        cost: 2,
        maxRedemptions: 2,
        maxPerCard: 1,
      })
    ).json<Json>();
    const cards = [await issue(), await issue(), await issue()];
    for (const c of cards) await post(owner, `/api/admin/loyalty/cards/${c.cardId}/adjust`, { delta: 5, type: "adjust" });
    const redeem = (c: { cardId: string }) =>
      post(host, `/api/admin/loyalty/cards/${c.cardId}/redeem`, { rewardId: reward.id });

    const first = await redeem(cards[0]);
    expect(first.status, first.body).toBe(200);
    expect(first.json<Json>()).toMatchObject({ stampCount: 3, appliedDelta: -2 });

    expect((await patch(owner, `/api/admin/loyalty/rewards/${reward.id}`, { title: "Hafenrundfahrt 2" })).status).toBe(200);
    const again = await redeem(cards[0]);
    expect(again.status).toBe(409);
    expect(again.json<Json>().error).toMatch(/auf dieser Karte schon eingelöst/);
    expect((await redeem(cards[1])).status).toBe(200);
    const third = await redeem(cards[2]);
    expect(third.status).toBe(409);
    expect(third.json<Json>().error).toMatch(/vergriffen/);

    // The ledger points at the reward, whatever its title is now.
    const rows = await db
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.rewardId, reward.id));
    expect(rows).toHaveLength(2);
  });

  it("lets a 'Stufe' be redeemed without taking anything off the card", async () => {
    const tier = (
      await post(owner, "/api/admin/loyalty/rewards", { title: "Stammgast", kind: "threshold", cost: 3 })
    ).json<Json>();
    const card = await issue();
    await post(owner, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 4, type: "adjust" });
    const res = await post(host, `/api/admin/loyalty/cards/${card.cardId}/redeem`, { rewardId: tier.id });
    expect(res.status, res.body).toBe(200);
    expect(res.json<Json>()).toMatchObject({ stampCount: 4, appliedDelta: 0, redeemedCount: 1 });
  });
});

describe("ids that are no ids (AC-128)", () => {
  it("answers 404, never 500", async () => {
    const unknown = "00000000-0000-4000-8000-000000000000";
    const calls: [string, string, unknown?][] = [
      ["POST", "/api/admin/loyalty/cards/abc/adjust", { delta: 1 }],
      ["POST", "/api/admin/loyalty/cards/abc/redeem", {}],
      ["GET", "/api/admin/loyalty/cards/abc"],
      ["PATCH", "/api/admin/loyalty/cards/abc", { status: "blocked" }],
      ["DELETE", "/api/admin/loyalty/cards/abc"],
      ["POST", "/api/admin/loyalty/cards/abc/resend-email"],
      ["PATCH", "/api/admin/loyalty/rewards/abc", { title: "x" }],
      ["DELETE", "/api/admin/loyalty/rewards/abc"],
      ["DELETE", `/api/admin/loyalty/rewards/${unknown}`],
      ["POST", `/api/admin/loyalty/cards/${unknown}/adjust`, { delta: 1, idempotencyKey: "k1" }],
      ["POST", `/api/admin/loyalty/cards/${unknown}/redeem`, { idempotencyKey: "k2" }],
    ];
    for (const [method, path, json] of calls) {
      const res = await request(path, { method, jar: owner, json });
      expect(res.status, `${method} ${path}: ${res.body}`).toBe(404);
      expect(res.json<Json>().error).toMatch(/gibt es nicht/);
    }
  });
});

describe("refusals say why (AC-106, AC-111, AC-116, AC-123)", () => {
  it("names the field of a refused programme setting in German", async () => {
    const cases: [Json, RegExp][] = [
      [{ primaryColor: "rot" }, /Farbe wie #14422b/],
      [{ pointsPerEuro: "1,5" }, /Punkte pro Euro Umsatz/],
      [{ rewardPointsCost: -5 }, /Kosten der Belohnung in Punkten: mindestens 0/],
      [{ welcomeBonus: 5000 }, /Willkommensbonus: höchstens 1000/],
      [{ logoUrl: "javascript:alert(1)" }, /https:\/\//],
      // A bonus as large as the card would hand out a reward with every new card.
      [{ welcomeBonus: 10 }, /muss kleiner sein als die Stempel bis zur Belohnung/],
    ];
    for (const [body, pattern] of cases) {
      const res = await put(owner, "/api/admin/loyalty/program", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json<Json>().error).toMatch(pattern);
      expect(res.body).not.toContain("Invalid payload");
    }
    const denied = await put(host, "/api/admin/loyalty/program", { rewardTitle: "x" });
    expect(denied.status).toBe(403);
    expect(denied.json<Json>().error).toBe("Dafür fehlt Ihnen die Berechtigung.");
  });

  it("tells the admin page what the add-on allows and whether wallets are set up", async () => {
    const program = (await request("/api/admin/loyalty/program", { jar: host })).json<Json>();
    expect(program.meta).toMatchObject({ access: "full", wallet: { apple: false, google: false } });
    expect(program.meta.signupUrl).toMatch(/\/loyalty$/);
    expect(program).not.toHaveProperty("googleClassId");
  });

  it("shows a card past its date as expired and releases it only with a new date", async () => {
    const past = await post(owner, "/api/admin/loyalty/cards", {
      firstName: "Vera",
      lastName: "Vergangen",
      email: uniqueEmail("past"),
      sendEmail: false,
      expiresAt: "2020-01-01T22:59:59.000Z",
    });
    expect(past.status).toBe(400);
    expect(past.json<Json>().errors.expiresAt).toMatch(/Vergangenheit/);

    const card = await issue();
    await db
      .update(schema.loyaltyCards)
      .set({ expiresAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) })
      .where(eq(schema.loyaltyCards.id, card.cardId));
    const list = (await request(`/api/admin/loyalty/cards?q=${card.cardNumber}`, { jar: owner })).json<Json>();
    expect(list.cards).toHaveLength(1);
    expect(list.cards[0]).toMatchObject({ id: card.cardId, status: "active", effectiveStatus: "expired" });

    const stamp = await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1 });
    expect(stamp.status).toBe(409);
    expect(stamp.json<Json>().error).toMatch(/abgelaufen/);
    const release = await patch(owner, `/api/admin/loyalty/cards/${card.cardId}`, { status: "active" });
    expect(release.status).toBe(409);
    expect(release.json<Json>().error).toMatch(/neues Datum/);
    const renewed = await patch(owner, `/api/admin/loyalty/cards/${card.cardId}`, { expiresAt: null });
    expect(renewed.json<Json>()).toMatchObject({ effectiveStatus: "active" });
  });

  it("names the field when issuing a card is refused", async () => {
    const res = await post(owner, "/api/admin/loyalty/cards", { firstName: "A", lastName: "B", email: "test@lokal" });
    expect(res.status).toBe(400);
    expect(res.json<Json>().errors.email).toMatch(/E-Mail: Bitte eine vollständige E-Mail-Adresse/);
  });
});

describe("what a new card starts with (VO-05)", () => {
  const history = async (cardId: string) =>
    (
      await db
        .select({ type: schema.loyaltyTransactions.type, delta: schema.loyaltyTransactions.delta, note: schema.loyaltyTransactions.note })
        .from(schema.loyaltyTransactions)
        .where(eq(schema.loyaltyTransactions.cardId, cardId))
    ).sort((a, b) => a.delta - b.delta);
  const stampsOf = async (cardId: string) =>
    (await db.select({ n: schema.loyaltyCards.stampCount }).from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, cardId)))[0].n;
  const setBonus = (welcomeBonus: number) =>
    db.update(schema.loyaltyPrograms).set({ welcomeBonus }).where(eq(schema.loyaltyPrograms.restaurantId, world.a1.restaurant.id));

  it("is in the card's history: the welcome bonus and the head start, each with its entry", async () => {
    await setBonus(1);
    try {
      const card = await issue({ initialStamps: 3 });
      // 3 from staff and 1 from the programme, as the form says.
      expect(await stampsOf(card.cardId)).toBe(4);
      expect(await history(card.cardId)).toEqual([
        { type: "adjust", delta: 1, note: "Willkommensbonus" },
        { type: "adjust", delta: 3, note: "Startguthaben bei der Ausgabe" },
      ]);
      // Neither entry is a visit: the first real credit is not held back.
      expect((await post(host, `/api/admin/loyalty/cards/${card.cardId}/adjust`, { delta: 1 })).status).toBe(200);
      expect(await stampsOf(card.cardId)).toBe(5);
    } finally {
      await setBonus(0);
    }
  });

  it("an empty card has an empty history", async () => {
    const card = await issue();
    expect(await stampsOf(card.cardId)).toBe(0);
    expect(await history(card.cardId)).toEqual([]);
  });
});

describe("issuing to a guest who has a card (AC-118)", () => {
  it("answers with the stored name and sends no second mail", async () => {
    const email = uniqueEmail("doppelt");
    const first = await post(owner, "/api/admin/loyalty/cards", { firstName: "Dora", lastName: "Doppelt", email });
    expect(first.status).toBe(201);
    expect(first.json<Json>()).toMatchObject({ created: true, emailSent: true });
    const again = await post(owner, "/api/admin/loyalty/cards", { firstName: "Anders", lastName: "Name", email });
    expect(again.status).toBe(200);
    expect(again.json<Json>()).toMatchObject({ created: false, firstName: "Dora", lastName: "Doppelt", emailSent: null });

    await guestMailSettled();
    const mails = await mailsTo(email);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe(`Ihre Treuekarte für ${world.a1.restaurant.name}`);
    // No wallet is set up on the test server: the mail must not offer one.
    expect(mails[0].html).not.toMatch(/apple\.pkpass|google-save|wallet-badges/);
    expect(mails[0].html).toContain("Guten Tag Dora,");
  });
});

describe("the print view (AC-101)", () => {
  it("is one document with the card and nothing of the admin shell", async () => {
    const card = await issue();
    const res = await request(`/admin/loyalty/cards/${card.cardId}/print`, { jar: owner });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body.match(/<html/g)).toHaveLength(1);
    expect(res.body).toContain(card.cardNumber);
    expect(res.body).toContain("data:image/png;base64,");
    expect(res.body).not.toMatch(/Dashboard|Reservierungen/);
  });

  it("is not for another restaurant, and a bad id is a 404", async () => {
    const card = await issue();
    expect((await request(`/admin/loyalty/cards/${card.cardId}/print`, { jar: foreign })).status).toBe(404);
    expect((await request("/admin/loyalty/cards/abc/print", { jar: owner })).status).toBe(404);
    expect([307, 302, 401]).toContain((await request(`/admin/loyalty/cards/${card.cardId}/print`)).status);
  });
});

describe("wallet links without wallet credentials (AC-103)", () => {
  it("answer with a page that says so, not with an error", async () => {
    const card = await issue();
    const slug = world.a1.restaurant.slug;
    for (const [file, wallet] of [
      ["apple.pkpass", "Apple Wallet"],
      ["google-save", "Google Wallet"],
    ]) {
      const res = await tenantRequest(slug, `/api/${slug}/loyalty/cards/${card.cardId}/${file}`);
      expect(res.status, file).toBe(404);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain(`${wallet} ist hier nicht verfügbar`);
      expect(res.body).toContain(`/loyalty/${card.cardId}`);
      expect(res.body).not.toMatch(/Fehler \d|konfiguriert/);

      const missing = await tenantRequest(slug, `/api/${slug}/loyalty/cards/abc/${file}`);
      expect(missing.status).toBe(404);
      expect(missing.body).toContain("Karte nicht gefunden");
    }
    await patch(owner, `/api/admin/loyalty/cards/${card.cardId}`, { status: "blocked" });
    const blocked = await tenantRequest(slug, `/api/${slug}/loyalty/cards/${card.cardId}/apple.pkpass`);
    expect(blocked.status).toBe(403);
    expect(blocked.body).toContain("Karte nicht mehr aktiv");
  });

  it("leaves the wallet buttons off the card page", async () => {
    const card = await issue();
    const slug = world.a1.restaurant.slug;
    const page = await tenantRequest(slug, `/loyalty/${card.cardId}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain(card.cardNumber);
    expect(page.body).not.toMatch(/apple\.pkpass|google-save|konfiguriert/);
    expect(page.body).toMatch(/<meta name="robots" content="noindex/);
    // A card number in the address is no card id (G-24).
    expect((await tenantRequest(slug, "/loyalty/abc")).status).toBe(404);
    expect((await tenantRequest(slug, `/loyalty/${card.cardNumber}`)).status).toBe(404);
  });
});

describe("the card list, one page at a time (LF-08)", () => {
  const N = 130;
  const list = (query: string, jar: CookieJar = owner) => request(`/api/admin/loyalty/cards${query}`, { jar });
  const pad = (i: number) => String(i).padStart(3, "0");

  beforeAll(async () => {
    const day = 24 * 3600 * 1000;
    const guests = await db
      .insert(schema.guests)
      .values(
        Array.from({ length: N }, (_, i) => ({
          restaurantId: world.a1.restaurant.id,
          firstName: "Paula",
          lastName: `Seite${pad(i + 1)}`,
          email: `paula.seite${pad(i + 1)}@platzeo-test.example`,
          phone: `+49 69 7770${pad(i + 1)}`,
        })),
      )
      .returning({ id: schema.guests.id });
    await db.insert(schema.loyaltyCards).values(
      guests.map((g, i) => ({
        programId: world.a1.program.id,
        guestId: g.id,
        cardNumber: `PGTEST-${String(i + 1).padStart(4, "0")}-QQ${pad(i + 1)}`.slice(0, 24),
        qrToken: `lf08-token-${pad(i + 1)}`,
        // 1..5 blocked, 6..12 past their date, the rest active.
        status: i < 5 ? ("blocked" as const) : ("active" as const),
        expiresAt: i >= 5 && i < 12 ? new Date(Date.now() - 2 * day) : null,
        stampCount: i % 10,
        issuedAt: new Date(Date.now() - (N - i) * 60_000),
        adminNotes: i === 116 ? "Stammtisch Kegelclub" : null,
      })),
    );
  });

  it("answers the first 50 with the totals, and the rest page by page without repeating a card", async () => {
    const first = await list("");
    expect(first.status).toBe(200);
    const body = first.json<Json>();
    expect(Object.keys(body).sort()).toEqual(["cards", "counts", "limit", "offset", "total"]);
    expect(body).toMatchObject({ limit: 50, offset: 0 });
    expect(body.cards).toHaveLength(50);
    const inDb = await db.select({ id: schema.loyaltyCards.id }).from(schema.loyaltyCards).where(eq(schema.loyaltyCards.programId, world.a1.program.id));
    expect(body.total).toBe(inDb.length);
    expect(body.counts.all).toBe(inDb.length);
    expect(body.counts.active + body.counts.blocked + body.counts.expired).toBe(inDb.length);
    // Newest first: the card issued last leads.
    const times = body.cards.map((c: Json) => new Date(c.issuedAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const seen = new Set<string>();
    const sizes: number[] = [];
    for (let offset = 0; offset < N + 50; offset += 50) {
      const page = (await list(`?q=Seite&limit=50&offset=${offset}`)).json<Json>();
      expect(page.total).toBe(N);
      sizes.push(page.cards.length);
      for (const c of page.cards) seen.add(c.id);
    }
    expect(sizes).toEqual([50, 50, 30, 0]);
    expect(seen.size).toBe(N);
  });

  it("finds a card that is not on the first page, by name, number and several words", async () => {
    const byName = (await list("?q=seite117")).json<Json>();
    expect(byName.total).toBe(1);
    expect(byName.cards[0]).toMatchObject({ lastName: "Seite117", cardNumber: "PGTEST-0117-QQ117" });
    // Oldest first, card 3 is on no first page of the default order.
    expect((await list("?q=PGTEST-0003")).json<Json>().cards.map((c: Json) => c.lastName)).toEqual(["Seite003"]);
    expect((await list("?q=pgtest0003qq003")).json<Json>().total).toBe(1);
    expect((await list(`?q=${encodeURIComponent("  PAULA   seite042 ")}`)).json<Json>().total).toBe(1);
    expect((await list(`?q=${encodeURIComponent("paula seite042 gibtsnicht")}`)).json<Json>().total).toBe(0);
    // The internal note is searched, but not when the till asks for names only.
    expect((await list("?q=kegelclub")).json<Json>().cards.map((c: Json) => c.lastName)).toEqual(["Seite117"]);
    expect((await list("?q=kegelclub&fields=name")).json<Json>().total).toBe(0);
    expect((await list("?q=seite117&fields=name")).json<Json>().total).toBe(1);
  });

  it("treats % and _ as text", async () => {
    expect((await list(`?q=${encodeURIComponent("Seite0")}`)).json<Json>().total).toBeGreaterThan(0);
    expect((await list(`?q=${encodeURIComponent("Seite_")}`)).json<Json>().total).toBe(0);
    expect((await list(`?q=${encodeURIComponent("Seite%")}`)).json<Json>().total).toBe(0);
    expect((await list(`?q=${encodeURIComponent("Sei%117")}`)).json<Json>().total).toBe(0);
    expect((await list(`?q=${encodeURIComponent("\\")}`)).status).toBe(200);
  });

  it("filters by the status as shown and counts the whole programme next to it", async () => {
    const blocked = (await list("?q=Seite&status=blocked&limit=200")).json<Json>();
    expect(blocked.total).toBe(5);
    expect(new Set(blocked.cards.map((c: Json) => c.effectiveStatus))).toEqual(new Set(["blocked"]));
    const expired = (await list("?q=Seite&status=expired&limit=200")).json<Json>();
    expect(expired.total).toBe(7);
    // Past their date with the stored status still "active".
    expect(new Set(expired.cards.map((c: Json) => `${c.status}/${c.effectiveStatus}`))).toEqual(new Set(["active/expired"]));
    const active = (await list("?q=Seite&status=active&limit=200")).json<Json>();
    expect(active.total).toBe(N - 12);
    expect(active.cards).toHaveLength(N - 12);
    // The counts do not follow the filters.
    expect(blocked.counts).toEqual(active.counts);
    expect(blocked.counts.blocked).toBeGreaterThanOrEqual(5);
    expect(blocked.counts.expired).toBeGreaterThanOrEqual(7);
    const withStamps = await db.select({ n: schema.loyaltyCards.stampCount }).from(schema.loyaltyCards).where(eq(schema.loyaltyCards.programId, world.a1.program.id));
    expect(blocked.counts.withBalance).toBe(withStamps.filter((c) => c.n > 0).length);
  });

  it("sorts in the database", async () => {
    const names = (await list("?q=Seite&sort=name&limit=5")).json<Json>().cards.map((c: Json) => c.lastName);
    expect(names).toEqual(["Seite001", "Seite002", "Seite003", "Seite004", "Seite005"]);
    const oldest = (await list("?q=Seite&sort=oldest&limit=3")).json<Json>().cards.map((c: Json) => c.lastName);
    expect(oldest).toEqual(["Seite001", "Seite002", "Seite003"]);
    const newest = (await list("?q=Seite&limit=2")).json<Json>().cards.map((c: Json) => c.lastName);
    expect(newest).toEqual(["Seite130", "Seite129"]);
    const balances = (await list("?q=Seite&sort=progress&limit=30")).json<Json>().cards.map((c: Json) => c.stampCount);
    expect(balances.slice(0, 13)).toEqual(Array(13).fill(9));
    expect([...balances].sort((a, b) => b - a)).toEqual(balances);
    const lastUsed = await list("?q=Seite&sort=lastUsed&limit=3");
    expect(lastUsed.status).toBe(200);
  });

  it("keeps contact data and QR tokens from a role without the export permission, in the rows and in the search", async () => {
    const mail = encodeURIComponent("paula.seite077@platzeo-test.example");
    const asOwner = (await list(`?q=${mail}`)).json<Json>();
    expect(asOwner.total).toBe(1);
    expect(asOwner.cards[0]).toMatchObject({ email: "paula.seite077@platzeo-test.example", qrToken: "lf08-token-077" });
    expect((await list("?q=7770077")).json<Json>().total).toBe(1);

    // The host is not told whether there is a card for an address or a phone number.
    expect((await list(`?q=${mail}`, host)).json<Json>().total).toBe(0);
    expect((await list("?q=7770077", host)).json<Json>().total).toBe(0);
    expect((await list("?q=lf08-token-077", host)).json<Json>().total).toBe(0);
    expect((await list("?q=lf08-token-077")).json<Json>().total).toBe(0);
    const asHost = await list("?q=seite077", host);
    expect(asHost.body).not.toContain("platzeo-test.example");
    expect(asHost.body).not.toContain("lf08-token");
    expect(asHost.json<Json>().cards[0]).toMatchObject({ lastName: "Seite077", email: null, phone: null, qrToken: null });
  });

  it("answers only the numbers for limit=0 and refuses parameters it does not know how to read", async () => {
    const none = (await list("?limit=0")).json<Json>();
    expect(none.cards).toEqual([]);
    expect(none.counts.all).toBeGreaterThanOrEqual(N);
    expect(none.total).toBe(none.counts.all);
    expect((await list("?limit=200&q=Seite")).json<Json>().cards).toHaveLength(N);

    for (const [query, sentence] of [
      ["?limit=201", /Anzahl pro Seite: Bitte eine ganze Zahl von 0 bis 200/],
      ["?limit=abc", /Anzahl pro Seite/],
      ["?limit=-1", /Anzahl pro Seite/],
      ["?offset=1.5", /Beginn der Seite/],
      ["?status=deleted", /Status/],
      ["?sort=random", /Sortierung/],
      [`?q=${"x".repeat(201)}`, /Suche: höchstens 200 Zeichen/],
    ] as const) {
      const res = await list(query);
      expect(res.status, query).toBe(400);
      expect(res.json<Json>().error, query).toMatch(sentence);
      expect(res.json<Json>().code).toBe("VALIDATION_FAILED");
    }
  });

  it("is the caller's restaurant only", async () => {
    const other = (await list("?q=Seite", foreign)).json<Json>();
    expect(other.total).toBe(0);
    expect(other.cards).toEqual([]);
    expect((await request("/api/admin/loyalty/cards")).status).toBe(401);
  });
});

describe("the public sign-up (AC-114, AC-123, G-34)", () => {
  const signup = (json: unknown, ip?: string) =>
    tenantRequest(world.a1.restaurant.slug, `/api/${world.a1.restaurant.slug}/loyalty/cards`, {
      method: "POST",
      json,
      ip,
    });

  it("answers a broken body and a wrong field with a German sentence", async () => {
    const broken = await tenantRequest(world.a1.restaurant.slug, `/api/${world.a1.restaurant.slug}/loyalty/cards`, {
      method: "POST",
      body: "{nope",
      headers: { "Content-Type": "application/json" },
    });
    expect(broken.status).toBe(400);
    expect(broken.json<Json>().error).toMatch(/nicht gelesen/);

    const res = await signup({ firstName: "", lastName: "X", email: "fenja@lokal", consent: true });
    expect(res.status).toBe(400);
    expect(res.json<Json>().errors).toMatchObject({
      firstName: expect.stringMatching(/Vornamen/),
      email: expect.stringMatching(/vollständige E-Mail-Adresse/),
    });
    expect(res.body).not.toContain("Invalid payload");
  });

  it("needs the guest's consent", async () => {
    const res = await signup({ firstName: "Gesa", lastName: "Gast", email: uniqueEmail("gesa") });
    expect(res.status).toBe(400);
    expect(res.json<Json>().errors.consent).toMatch(/stimmen Sie/);
  });

  it("does not count typos against the hourly limit", async () => {
    const ip = "203.0.113.77";
    for (let i = 0; i < 7; i++) {
      expect((await signup({ firstName: "", lastName: "X", email: "bad", consent: true }, ip)).status).toBe(400);
    }
    const ok = await signup({ firstName: "Gesa", lastName: "Gast", email: uniqueEmail("gesa"), consent: true }, ip);
    expect(ok.status, ok.body).toBe(200);
    expect(ok.json<Json>()).toMatchObject({ ok: true, emailSent: true });
    // The limit itself still holds: five cards an hour from one address.
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (await signup({ firstName: "Gesa", lastName: "Gast", email: uniqueEmail("gesa"), consent: true }, ip)).status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 200, 429]);
  });

  it("answers like 'no programme' when the programme is switched off", async () => {
    await put(owner, "/api/admin/loyalty/program", { active: false });
    try {
      const res = await signup({ firstName: "Gesa", lastName: "Gast", email: uniqueEmail("gesa"), consent: true });
      expect(res.status).toBe(404);
      expect(res.json<Json>().error).toBe("Zurzeit werden hier keine Treuekarten ausgegeben.");
      expect((await tenantRequest(world.a1.restaurant.slug, "/loyalty")).status).toBe(404);
    } finally {
      await put(owner, "/api/admin/loyalty/program", { active: true });
    }
  });

  it("refuses a NUL character with a sentence and does not count it against the limit (AC-114)", async () => {
    const ip = "203.0.113.78";
    for (let i = 0; i < 6; i++) {
      const res = await signup({ firstName: "A\u0000B", lastName: "Gast", email: uniqueEmail("nul"), consent: true }, ip);
      expect(res.status, res.body).toBe(400);
      expect(res.json<Json>()).toMatchObject({ code: "INVALID_JSON", error: expect.stringMatching(/nicht gelesen/) });
    }
    const ok = await signup({ firstName: "Nora", lastName: "Null", email: uniqueEmail("nul"), consent: true }, ip);
    expect(ok.status, ok.body).toBe(200);

    const staff = await post(owner, "/api/admin/loyalty/cards", {
      firstName: "Karla",
      lastName: "Kar\u0000te",
      email: uniqueEmail("nul"),
      sendEmail: false,
    });
    expect(staff.status, staff.body).toBe(400);
    expect(staff.json<Json>()).toMatchObject({ code: "INVALID_JSON", error: expect.stringMatching(/nicht gelesen/) });
  });

  it("issues no card for an archived or a locked restaurant (LA-05)", async () => {
    const id = world.a1.restaurant.id;
    const [before] = await db
      .select({ status: schema.restaurants.status })
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, id));
    try {
      for (const status of ["archived", "suspended"] as const) {
        await db.update(schema.restaurants).set({ status }).where(eq(schema.restaurants.id, id));
        const email = uniqueEmail("zu");
        const res = await signup({ firstName: "Zita", lastName: "Zu", email, consent: true });
        expect(res.status, status).toBe(404);
        expect(res.json<Json>().error).toBe("Zurzeit werden hier keine Treuekarten ausgegeben.");
        expect(await db.select().from(schema.guests).where(eq(schema.guests.email, email))).toHaveLength(0);
      }
    } finally {
      await db.update(schema.restaurants).set({ status: before.status }).where(eq(schema.restaurants.id, id));
    }
  });
});
