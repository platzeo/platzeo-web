/**
 * M-015, owner's decision of 2026-10-12: Platzeo generates an Impressum
 * from the restaurant's facts, going live needs an Impressum (own link or
 * complete facts), restaurants that are live without one stay live, and the
 * generated privacy notice stays hidden while its switch is off (the test
 * server builds without NEXT_PUBLIC_PRIVACY_TEMPLATE).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createBookableRestaurant, createUser, type TestUser } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { COMPLETE_IMPRESSUM, giveImpressum } from "../helpers/impressum";

async function rowOf(id: string) {
  const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id));
  return row;
}

function jarOf(user: TestUser): Promise<CookieJar> {
  return login(user.email, user.password);
}

beforeAll(async () => {
  await resetDb();
});

describe("going live needs an Impressum", () => {
  it("is refused on both screens without one, and allowed once the facts are saved", async () => {
    const { restaurant } = await createBookableRestaurant({ status: "setup", bookingPageActive: false });
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const jar = await jarOf(owner);

    const guide = await request("/api/admin/setup", { jar });
    expect(guide.json()).toMatchObject({
      hasImprint: false,
      steps: [
        { id: "hours", done: true },
        { id: "tables", done: true },
        { id: "imprint", done: false },
        { id: "bookingPage", done: false },
      ],
    });

    for (const res of [
      await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } }),
      await request("/api/admin/restaurant", { method: "PUT", jar, json: { bookingPageActive: true } }),
    ]) {
      expect(res.status, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: "SETUP_INCOMPLETE", missing: ["imprint"] });
      expect(res.json<{ error: string }>().error).toContain("fehlt noch: ein Impressum");
    }
    expect(await rowOf(restaurant.id)).toMatchObject({ status: "setup", bookingPageActive: false });

    // Half the facts are saved, and are not enough.
    const half = await request("/api/admin/restaurant", {
      method: "PUT",
      jar,
      json: { impressum: { legalName: "Maria Muster", legalForm: "einzelunternehmen", email: "" } },
    });
    expect(half.status, half.body).toBe(200);
    expect((await rowOf(restaurant.id)).impressum).toEqual({ legalName: "Maria Muster", legalForm: "einzelunternehmen" });
    expect((await request("/api/admin/setup", { method: "POST", jar, json: { bookingPageActive: true } })).status).toBe(409);

    // A malformed value is refused with a sentence for the form.
    const bad = await request("/api/admin/restaurant", { method: "PUT", jar, json: { impressum: { ...COMPLETE_IMPRESSUM, email: "kein-at" } } });
    expect(bad.status).toBe(400);
    expect(bad.json<{ errors: Record<string, string> }>().errors.impressum).toContain("E-Mail-Adresse");

    // The complete facts and the switch in one save: the facts count.
    const live = await request("/api/admin/restaurant", { method: "PUT", jar, json: { impressum: COMPLETE_IMPRESSUM, bookingPageActive: true } });
    expect(live.status, live.body).toBe(200);
    expect(await rowOf(restaurant.id)).toMatchObject({ status: "active", bookingPageActive: true, impressum: COMPLETE_IMPRESSUM });
  });

  it("fills what is empty in the profile, and leaves the rest alone", async () => {
    const { restaurant } = await createBookableRestaurant({ phone: "+49 30 111111", address: "", city: "", email: null });
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const res = await request("/api/admin/restaurant", { method: "PUT", jar: await jarOf(owner), json: { impressum: COMPLETE_IMPRESSUM } });
    expect(res.status, res.body).toBe(200);
    expect(await rowOf(restaurant.id)).toMatchObject({
      address: "Hauptstraße 1, 31134 Hildesheim",
      city: "Hildesheim",
      email: "kontakt@muster.example",
      phone: "+49 30 111111",
    });
  });

  it("is allowed with an own Impressum link", async () => {
    const { restaurant } = await createBookableRestaurant({
      status: "setup",
      bookingPageActive: false,
      impressumUrl: "https://haus.example/impressum",
    });
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const res = await request("/api/admin/setup", { method: "POST", jar: await jarOf(owner), json: { bookingPageActive: true } });
    expect(res.status, res.body).toBe(200);
  });

  it("keeps a restaurant live that went live before, and lists no step for it", async () => {
    const { restaurant } = await createBookableRestaurant({ status: "active", bookingPageActive: true });
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const state = await request("/api/admin/setup", { jar: await jarOf(owner) });
    expect(state.json()).toMatchObject({ hasImprint: false, bookingPageActive: true, steps: null });
    const pub = await request(`/api/booking/${restaurant.slug}`);
    expect(pub.json()).toMatchObject({ bookingOpen: true, impressumUrl: null });
  });

  it("lets only those who may change the booking page save the facts", async () => {
    const { restaurant } = await createBookableRestaurant();
    const host = await createUser({ role: "host", restaurantId: restaurant.id });
    const manager = await createUser({ role: "manager", restaurantId: restaurant.id });
    const json = { impressum: COMPLETE_IMPRESSUM };
    expect((await request("/api/admin/restaurant", { method: "PUT", jar: await jarOf(host), json })).status).toBe(403);
    expect((await request("/api/admin/restaurant", { method: "PUT", jar: await jarOf(manager), json })).status).toBe(200);
  });
});

describe("the generated Impressum page", () => {
  it("is served on the restaurant's address and linked from the booking page, the embed and the API", async () => {
    const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Linde", bookingLanguage: "de" });
    await giveImpressum(restaurant.id, { ...COMPLETE_IMPRESSUM, vatId: "DE123456789" });

    const page = await tenantRequest(restaurant.slug, "/impressum");
    expect(page.status).toBe(200);
    // React separates text parts with comments; the reader sees one line.
    page.body = page.body.replaceAll("<!-- -->", "");
    expect(page.body).toContain("Angaben gemäß § 5 DDG");
    expect(page.body).toContain("Maria Muster");
    expect(page.body).toContain("Hauptstraße 1");
    expect(page.body).toContain("kontakt@muster.example");
    expect(page.body).toContain("Umsatzsteuer-Identifikationsnummer gemäß § 27a Umsatzsteuergesetz: DE123456789");

    const en = await tenantRequest(restaurant.slug, "/impressum?lang=en");
    expect(en.body).toContain("Information pursuant to § 5 DDG");

    const pub = await request(`/api/booking/${restaurant.slug}`);
    const links = pub.json<{ impressumUrl: string | null; privacyUrl: string | null; impressum?: unknown }>();
    expect(links.impressumUrl).toMatch(new RegExp(`^http://${restaurant.slug}\\.localhost:\\d+/impressum$`));
    expect(links.privacyUrl).toBeNull();
    // The stored facts are not part of the payload; the page shows them.
    expect(links.impressum).toBeUndefined();

    for (const path of ["/", "/embed"]) {
      const html = (await tenantRequest(restaurant.slug, path)).body;
      expect(html, path).toContain(`${restaurant.slug}.localhost`);
      expect(html, path).toMatch(/href="http:\/\/[^"]+\/impressum"[^>]*>Impressum</);
    }
  });

  it("sends a restaurant with its own link there, and does not exist with incomplete facts", async () => {
    const own = await createBookableRestaurant({ impressumUrl: "https://haus.example/impressum" });
    await giveImpressum(own.restaurant.id);
    const redirected = await tenantRequest(own.restaurant.slug, "/impressum");
    expect(redirected.status).toBeGreaterThanOrEqual(300);
    expect(redirected.status).toBeLessThan(400);
    expect(redirected.location).toBe("https://haus.example/impressum");

    const half = await createBookableRestaurant();
    await giveImpressum(half.restaurant.id, { ...COMPLETE_IMPRESSUM, phone: undefined });
    expect((await tenantRequest(half.restaurant.slug, "/impressum")).status).toBe(404);
    expect((await request(`/api/booking/${half.restaurant.slug}`)).json()).toMatchObject({ impressumUrl: null });
  });
});

describe("the generated privacy notice while its switch is off", () => {
  it("does not exist and nothing links to it", async () => {
    const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Ohne Link" });
    await giveImpressum(restaurant.id);
    expect((await tenantRequest(restaurant.slug, "/datenschutz")).status).toBe(404);
    expect((await tenantRequest(restaurant.slug, "/datenschutz?lang=en")).status).toBe(404);
    expect((await request(`/api/booking/${restaurant.slug}`)).json()).toMatchObject({ privacyUrl: null });
    for (const path of ["/", "/embed"]) {
      const html = (await tenantRequest(restaurant.slug, path)).body;
      expect(html, path).not.toMatch(new RegExp(`${restaurant.slug}\\.localhost:\\d+/datenschutz`));
    }

    // A restaurant with its own policy is not sent anywhere either.
    const own = await createBookableRestaurant({ privacyUrl: "https://haus.example/datenschutz" });
    expect((await tenantRequest(own.restaurant.slug, "/datenschutz")).status).toBe(404);
  });
});
