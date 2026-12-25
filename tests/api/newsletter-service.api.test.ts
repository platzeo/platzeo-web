/**
 * The newsletter services (lib/integrations/newsletter.ts), against a
 * stand-in for the three. The first part connects through the server and
 * books there; the queue is then emptied with the app's own code in this
 * process, where the clock can be set.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const slot = process.env.PLATZEO_TEST_SLOT;
  process.env.DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/platzeo_test${slot && slot !== "0" ? `_${slot}` : ""}`;
});

import { addDaysStr, todayStr } from "@/lib/dates";
import { drainNewsletter } from "@/lib/integrations/newsletter";
import { SERVICE_LABELS, type NewsletterKind } from "@/lib/integrations/services";
import { takeOverUnsubscribes } from "@/lib/integrations/unsubscribes";
import { LOCAL_TWO_FACTOR_KEY } from "../../scripts/local-keys.mjs";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { FAKE_NEWSLETTER_PORT, uniqueEmail } from "../helpers/env";
import { KEYS, md5, startFakeNewsletter, type FakeNewsletter } from "../helpers/fake-newsletter";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

const PATH = "/api/admin/connections/services";
const MINUTE = 60_000;
const later = (ms: number) => new Date(Date.now() + ms);

let fake: FakeNewsletter;
let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  process.env.TWO_FACTOR_KEY = LOCAL_TWO_FACTOR_KEY;
  for (const name of ["BREVO", "MAILCHIMP", "CLEVERREACH"]) {
    process.env[`${name}_API_URL`] = `http://127.0.0.1:${FAKE_NEWSLETTER_PORT}/${name.toLowerCase()}`;
  }
  await resetDb();
  fake = await startFakeNewsletter();
}, 120_000);

afterAll(async () => {
  await fake.close();
  const client = (globalThis as unknown as { dbClient?: { end: (o: { timeout: number }) => Promise<void> } }).dbClient;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await client?.end({ timeout: 5 });
});

beforeEach(async () => {
  fake.reset();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
});

const connect = (kind: NewsletterKind, settings: Record<string, string>) =>
  request(`${PATH}/${kind}`, { method: "PUT", jar: owner, json: { credentials: KEYS[kind], settings } });

const book = (email: string, newsletterOptIn: boolean, inDays = 3) =>
  request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date: addDaysStr(todayStr(), inDays), time: "18:00", partySize: 2, firstName: "Greta", lastName: "Gast", email, phone: "+49 30 1234", newsletterOptIn },
  });

const guestOf = async (email: string) =>
  (await db.select().from(schema.guests).where(and(eq(schema.guests.restaurantId, home.restaurant.id), eq(schema.guests.email, email))))[0];
const contacts = () => db.select().from(schema.newsletterContacts);

/** Until nothing waits any more, whoever of the two processes sends it. */
async function settled() {
  await vi.waitFor(
    async () => {
      await drainNewsletter();
      expect((await contacts()).filter((c) => c.status === "pending")).toEqual([]);
    },
    { timeout: 15_000, interval: 200 },
  );
}

describe("connecting a service", () => {
  it("refuses a wrong key, keeps a right one sealed, and shows the box only then", async () => {
    const shown = async () => (await request(`/api/booking/${home.restaurant.slug}`)).json<{ newsletterEnabled: boolean }>().newsletterEnabled;
    const wrong = await request(`${PATH}/brevo`, { jar: owner, json: { credentials: { key: "nope" } } });
    expect(wrong.status).toBe(400);
    expect(wrong.json<{ errors: { key: string } }>().errors.key).toContain("API-Schlüssel nicht an");

    const choices = await request(`${PATH}/brevo`, { jar: owner, json: { credentials: KEYS.brevo } });
    expect(choices.json()).toEqual({
      lists: [{ id: "7", name: "Stammgäste" }, { id: "8", name: "Presse" }],
      templates: [{ id: "3", name: "Bestätigung" }],
    });
    // The switch of the booking page alone shows nothing.
    await db.update(schema.restaurants).set({ newsletterEnabled: true }).where(eq(schema.restaurants.id, home.restaurant.id));
    expect(await shown()).toBe(false);

    const saved = await connect("brevo", { list: "7", template: "3" });
    expect(saved.status, saved.body).toBe(201);
    expect(await shown()).toBe(true);
    expect((await connect("mailchimp", { list: "a1b2c3" })).status).toBe(409);

    const [row] = await db.select().from(schema.connections).where(eq(schema.connections.restaurantId, home.restaurant.id));
    expect(JSON.stringify(row)).not.toContain(KEYS.brevo.key);
    expect((await request("/api/admin/connections", { jar: owner })).body).not.toContain(row.secret);
  });
});

describe("a booking", () => {
  it("sends nobody without the tick, and with it name and address only", async () => {
    await connect("brevo", { list: "7", template: "3" });
    const [silent, email] = [uniqueEmail("still"), uniqueEmail("greta")];
    expect((await book(silent, false)).status).toBe(201);
    expect((await book(email, true)).status).toBe(201);
    await settled();
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].path).toBe("/contacts/doubleOptinConfirmation");
    expect(fake.writes[0].body).toEqual({
      email,
      attributes: { VORNAME: "Greta", NACHNAME: "Gast", FIRSTNAME: "Greta", LASTNAME: "Gast" },
      includeListIds: [7],
      templateId: 3,
      redirectionUrl: expect.stringContaining(home.restaurant.slug),
    });
  });

  it("goes through while the service is down, and the guest arrives there an hour later", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    fake.down = true;
    const email = uniqueEmail("geduld");
    expect((await book(email, true)).status).toBe(201);
    for (const minutes of [1, 3, 10, 45]) await drainNewsletter({ now: later(minutes * MINUTE) });
    expect((await contacts()).find((c) => c.email === email)).toMatchObject({ status: "pending" });
    const [row] = await db.select().from(schema.connections).where(eq(schema.connections.restaurantId, home.restaurant.id));
    expect(row.lastError).toBe("Mailchimp antwortet gerade nicht.");

    fake.down = false;
    await drainNewsletter({ now: later(200 * MINUTE) });
    expect(fake.members.mailchimp.get(md5(email))).toEqual({ state: "pending", name: { FNAME: "Greta", LNAME: "Gast" } });
    expect(fake.writes).toHaveLength(1);
  });

  it("keeps nothing of a sign-up that was withdrawn before the service heard of it", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    fake.down = true;
    const email = uniqueEmail("anders");
    await book(email, true);
    await vi.waitFor(async () => expect((await contacts()).find((c) => c.email === email)?.attempts).toBeGreaterThan(0), { timeout: 10_000 });
    const guest = await guestOf(email);
    await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: false } });
    fake.down = false;
    await drainNewsletter({ now: later(10 * MINUTE) });
    expect(fake.members.mailchimp.has(md5(email))).toBe(false);
    expect((await contacts()).find((c) => c.email === email)).toMatchObject({ wanted: "off", status: "done" });
  });
});

/** Known before the tick, so there is no consent on our record: only the service was asked. */
async function wishes(email: string) {
  expect((await book(email, false, 4)).status).toBe(201);
  expect((await book(email, true)).status).toBe(201);
  await settled();
  fake.members.mailchimp.set(md5(email), { state: "subscribed" });
  const guest = await guestOf(email);
  expect(guest.marketingConsent).toBe(false);
  return guest;
}

async function erase(guestId: string) {
  await db.delete(schema.reservations).where(eq(schema.reservations.guestId, guestId));
  const res = await request(`/api/admin/guests/${guestId}`, { method: "DELETE", jar: owner });
  expect(res.status, res.body).toBe(200);
  await settled();
}

describe("leaving", () => {
  it("deletes a guest at the service who withdrew first and is deleted later", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    const email = uniqueEmail("erst-dann");
    const guest = await wishes(email);
    // The button next to the wish on the guest record.
    const wish = async () => (await request(`/api/admin/guests/${guest.id}`, { jar: owner })).json<{ newsletterWishAt: string | null }>().newsletterWishAt;
    expect(await wish()).not.toBeNull();
    await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: false } });
    await settled();
    expect(await wish()).toBeNull();
    expect(fake.members.mailchimp.get(md5(email))?.state).toBe("unsubscribed");
    await erase(guest.id);
    expect(fake.members.mailchimp.has(md5(email))).toBe(false);
  });

  it("deletes a guest at the service whose sign-up was made before the service was connected again", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    const email = uniqueEmail("wieder");
    const guest = await wishes(email);
    expect((await request(`${PATH}/mailchimp`, { method: "DELETE", jar: owner })).status).toBe(200);
    expect((await connect("mailchimp", { list: "a1b2c3" })).status).toBe(201);
    await erase(guest.id);
    expect(fake.members.mailchimp.has(md5(email))).toBe(false);
  });

  it("takes the old address off the list when staff remove or change it", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    const [removed, changed, next] = [uniqueEmail("ohne"), uniqueEmail("alt"), uniqueEmail("neu")];
    for (const [email, becomes] of [[removed, ""], [changed, next]]) {
      expect((await book(email, true)).status).toBe(201);
      await settled();
      fake.members.mailchimp.set(md5(email), { state: "subscribed" });
      const guest = await guestOf(email);
      const res = await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { email: becomes } });
      expect(res.status, res.body).toBe(200);
      await settled();
      expect(fake.members.mailchimp.get(md5(email))?.state).toBe("unsubscribed");
    }
    expect(fake.members.mailchimp.has(md5(next))).toBe(false);
    expect((await guestOf(next)).marketingConsent).toBe(false);
  });

  it("does not take an answer it cannot read for a withdrawal that arrived", async () => {
    await connect("mailchimp", { list: "a1b2c3" });
    const email = uniqueEmail("unklar");
    const guest = await wishes(email);
    fake.garbled = true;
    await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: false } });
    const row = async () => (await contacts()).find((c) => c.email === email);
    await vi.waitFor(async () => {
      await drainNewsletter();
      expect((await row())?.attempts).toBeGreaterThan(0);
    }, { timeout: 10_000, interval: 200 });
    expect(await row()).toMatchObject({ wanted: "off", status: "pending" });
    fake.garbled = false;
    await drainNewsletter({ now: later(24 * 60 * MINUTE) });
    expect(fake.members.mailchimp.get(md5(email))?.state).toBe("unsubscribed");
  });

  // What each service has of a guest: subscribed, after the withdrawal, after the deletion.
  const cases: [NewsletterKind, Record<string, string>, (email: string) => void, (email: string) => unknown, unknown][] = [
    ["brevo", { list: "7", template: "3" }, (e) => fake.members.brevo.set(e, { state: "", lists: [7, 8] }), (e) => fake.members.brevo.get(e)?.lists, [8]],
    ["mailchimp", { list: "a1b2c3" }, (e) => fake.members.mailchimp.set(md5(e), { state: "subscribed" }), (e) => fake.members.mailchimp.get(md5(e))?.state, "unsubscribed"],
    ["cleverreach", { list: "f1" }, (e) => fake.members.cleverreach.set(e, { state: "active" }), (e) => fake.members.cleverreach.get(e)?.state, undefined],
  ];

  it.each(cases)("%s: a withdrawn consent goes off the list, a deleted guest out of the service", async (kind, settings, confirm, state, afterwards) => {
    expect((await connect(kind, settings)).status).toBe(201);
    const [email, other] = [uniqueEmail("weg"), uniqueEmail("vergessen")];
    for (const address of [email, other]) {
      await book(address, true);
      await settled();
      confirm(address);
    }
    if (kind === "brevo") fake.members.brevo.set(other, { state: "", lists: [7] });

    // Subscribed already: another tick must not take the subscription away.
    fake.writes = [];
    await db.update(schema.newsletterContacts).set({ wantedAt: later(-2 * 24 * 60 * MINUTE) }).where(eq(schema.newsletterContacts.email, email));
    expect((await book(email, true, 5)).status).toBe(201);
    await settled();
    expect(fake.writes).toEqual([]);

    const guest = await guestOf(email);
    await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: false } });
    await settled();
    expect(state(email)).toEqual(afterwards);

    const forgotten = await guestOf(other);
    await db.delete(schema.reservations).where(eq(schema.reservations.guestId, forgotten.id));
    expect((await request(`/api/admin/guests/${forgotten.id}`, { method: "DELETE", jar: owner })).status).toBe(200);
    await settled();
    const left = kind === "mailchimp" ? fake.members.mailchimp.has(md5(other)) : fake.members[kind].has(other);
    expect(left).toBe(false);
    // And the address of a deleted guest does not stay with us either.
    expect((await contacts()).filter((c) => c.email === other)).toEqual([]);
  });
});

describe("unsubscribing at the service", () => {
  const SETTINGS: Record<NewsletterKind, Record<string, string>> = {
    brevo: { list: "7", template: "3" },
    mailchimp: { list: "a1b2c3" },
    cleverreach: { list: "f1" },
  };
  const put = (kind: NewsletterKind, email: string, left: Date | null) => {
    const states = { brevo: ["", "blocked"], mailchimp: ["subscribed", "unsubscribed"], cleverreach: ["active", "inactive"] }[kind];
    fake.members[kind].set(kind === "mailchimp" ? md5(email) : email, {
      state: states[left ? 1 : 0],
      email,
      lists: [7],
      ...(left ? { leftAt: left } : {}),
    });
  };
  const contactOf = async (email: string) => (await contacts()).find((c) => c.email === email);
  async function subscribe(kind: NewsletterKind, email: string) {
    expect((await book(email, true)).status).toBe(201);
    await settled();
    put(kind, email, null);
    expect((await guestOf(email)).marketingConsent).toBe(true);
  }

  it.each(["brevo", "mailchimp", "cleverreach"] as const)("%s: ends the consent here the next night, for those who left only", async (kind) => {
    expect((await connect(kind, SETTINGS[kind])).status).toBe(201);
    const [leaves, stays] = [uniqueEmail("geht"), uniqueEmail("bleibt")];
    await subscribe(kind, leaves);
    await subscribe(kind, stays);
    put(kind, leaves, later(MINUTE));
    fake.writes = [];

    // Not reached the first night: asked again the next one.
    fake.down = true;
    await takeOverUnsubscribes(later(2 * MINUTE));
    expect((await guestOf(leaves)).marketingConsent).toBe(true);
    fake.down = false;
    await takeOverUnsubscribes(later(3 * MINUTE));

    const gone = await guestOf(leaves);
    expect(gone).toMatchObject({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null });
    expect(await contactOf(leaves)).toMatchObject({ wanted: "off", status: "done" });
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, gone.id));
    expect(log.map((e) => e.summary)).toContainEqual(expect.stringContaining(`Newsletter bei ${SERVICE_LABELS[kind]} abbestellt`));
    expect((await guestOf(stays)).marketingConsent).toBe(true);
    expect(await contactOf(stays)).toMatchObject({ wanted: "on" });
    // The service is asked, never told.
    expect(fake.writes).toEqual([]);
  });

  it("does not hold an old unsubscribe against somebody who said yes since", async () => {
    await connect("mailchimp", SETTINGS.mailchimp);
    const email = uniqueEmail("wieder-dabei");
    await subscribe("mailchimp", email);
    put("mailchimp", email, later(-60 * MINUTE));
    await takeOverUnsubscribes();
    expect((await guestOf(email)).marketingConsent).toBe(true);
  });
});
