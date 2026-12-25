/**
 * Time and sentence of a guest's newsletter and loyalty consent (MF-13,
 * part b, migration 0069), over real HTTP: written by the booking and the
 * loyalty sign-up, shown on the guest record, gone when the newsletter
 * consent is withdrawn.
 */
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { connectNewsletter } from "../helpers/connections";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

const LABEL = "Ja, schicken Sie mir den Hafenbrief.";
const CARD_TEXT = "Ich bin einverstanden, dass meine Angaben für die Treuekarte gespeichert werden.";

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ newsletterEnabled: true, newsletterLabel: LABEL });
  await connectNewsletter(home.restaurant.id);
  owner = await login(home.owner.email, home.owner.password);
  await db.insert(schema.loyaltyPrograms).values({
    restaurantId: home.restaurant.id,
    slug: randomBytes(4).toString("hex"),
    active: true,
    signupPublic: true,
    mode: "stamp",
    stampsRequired: 10,
    rewardTitle: "Ein Hauptgericht gratis",
    signupConsentText: CARD_TEXT,
  });
});

// Each booking on a day of its own, so no table runs out.
let day = 2;
const book = (email: string, json: Record<string, unknown> = {}) =>
  request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date: addDaysStr(todayStr(), ++day), time: "18:00", partySize: 2, firstName: "Greta", lastName: "Gast", email, ...json },
  });

async function guestByEmail(email: string) {
  const [g] = await db
    .select()
    .from(schema.guests)
    .where(and(eq(schema.guests.restaurantId, home.restaurant.id), eq(schema.guests.email, email)));
  return g;
}

function justNow(at: Date | null | undefined) {
  expect(at).toBeInstanceOf(Date);
  expect(Math.abs(Date.now() - at!.getTime())).toBeLessThan(120_000);
}

describe("the newsletter consent", () => {
  it("keeps when it was given and the restaurant's sentence, and is shown on the guest record", async () => {
    const email = uniqueEmail("newsletter");
    const res = await book(email, { newsletterOptIn: true });
    expect(res.status, res.body).toBe(201);
    const guest = await guestByEmail(email);
    expect(guest).toMatchObject({ marketingConsent: true, marketingConsentText: LABEL });
    justNow(guest.marketingConsentAt);

    const record = (await request(`/api/admin/guests/${guest.id}`, { jar: owner })).json<{
      marketingConsentAt: string | null;
      marketingConsentText: string | null;
    }>();
    expect(record).toMatchObject({ marketingConsentAt: guest.marketingConsentAt!.toISOString(), marketingConsentText: LABEL });
  });

  it("the default sentence in the form's language when the restaurant has no label of its own", async () => {
    await db.update(schema.restaurants).set({ newsletterLabel: null }).where(eq(schema.restaurants.id, home.restaurant.id));
    try {
      const email = uniqueEmail("newsletter-en");
      expect((await book(email, { newsletterOptIn: true, lang: "en" })).status).toBe(201);
      expect((await guestByEmail(email)).marketingConsentText).toBe("I would like to receive the newsletter");
    } finally {
      await db.update(schema.restaurants).set({ newsletterLabel: LABEL }).where(eq(schema.restaurants.id, home.restaurant.id));
    }
  });

  it("a known guest who ticks the box: time and sentence are kept, but only the service decides who is subscribed", async () => {
    const email = uniqueEmail("wieder-da");
    expect((await book(email)).status).toBe(201);
    expect((await book(email, { newsletterOptIn: true })).status).toBe(201);
    const guest = await guestByEmail(email);
    expect(guest).toMatchObject({ marketingConsent: false, marketingConsentText: LABEL });
    justNow(guest.marketingConsentAt);
  });

  it("without the tick nothing is stored", async () => {
    const email = uniqueEmail("kein-newsletter");
    expect((await book(email)).status).toBe(201);
    expect(await guestByEmail(email)).toMatchObject({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null });
  });

  it("withdrawn by staff on the guest's word: the time and the sentence go with it", async () => {
    const email = uniqueEmail("abbestellt");
    await book(email, { newsletterOptIn: true });
    const guest = await guestByEmail(email);
    const res = await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: false } });
    expect(res.status, res.body).toBe(200);
    expect(await guestByEmail(email)).toMatchObject({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null });

    // Staff cannot give the consent in the guest's place.
    const give = await request(`/api/admin/guests/${guest.id}`, { method: "PUT", jar: owner, json: { marketingConsent: true } });
    expect(give.status).toBe(400);
    expect((await guestByEmail(email)).marketingConsent).toBe(false);
  });
});

describe("the loyalty consent", () => {
  it("keeps when the guest signed up and the sentence of the form", async () => {
    const email = uniqueEmail("karte");
    const res = await request(`/api/${home.restaurant.slug}/loyalty/cards`, {
      json: { firstName: "Karl", lastName: "Karte", email, consent: true },
    });
    expect(res.status, res.body).toBe(200);
    const guest = await guestByEmail(email);
    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.guestId, guest.id));
    expect(card.consentText).toBe(CARD_TEXT);
    justNow(card.consentAt);
  });

  it("issued by staff: the sentence staff confirmed", async () => {
    const email = uniqueEmail("karte-staff");
    const res = await request("/api/admin/loyalty/cards", {
      method: "POST",
      jar: owner,
      json: { firstName: "Stefanie", lastName: "Staff", email, consent: true, sendEmail: false },
    });
    expect(res.status, res.body).toBeLessThan(300);
    const guest = await guestByEmail(email);
    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.guestId, guest.id));
    expect(card.consentText).toBe("Der Gast hat der Treuekarte zugestimmt.");
    justNow(card.consentAt);
  });
});
