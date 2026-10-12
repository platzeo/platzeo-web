/**
 * The guest-facing loyalty pages of a restaurant:
 *  - they name the restaurant, not the booking page's headline (V2G-301);
 *  - "Weitere Belohnungen" does not repeat the main reward (V2G-307);
 *  - a locked or archived restaurant offers no sign-up form (S2GP-2);
 *  - the form says where the privacy information is, also without a link
 *    of the restaurant (S2GP-4);
 *  - the wallet "not available" page follows a dark restaurant (V2G-307).
 */
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { tenantHost, uniqueEmail } from "../helpers/env";
import { createRestaurant, type Restaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const token = (n: number) => randomBytes(n).toString("hex");

async function restaurantWithProgramme(overrides: Partial<typeof schema.restaurants.$inferInsert> = {}) {
  const restaurant = await createRestaurant({
    name: "Gasthaus Probe",
    pageTitle: "Tisch reservieren bei uns",
    ...overrides,
  });
  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({
      restaurantId: restaurant.id,
      slug: token(4),
      active: true,
      signupPublic: true,
      mode: "stamp",
      stampsRequired: 10,
      rewardTitle: "Ein Hauptgericht gratis",
    })
    .returning();
  return { restaurant, program };
}

const page = (restaurant: Restaurant, path = "/loyalty") => request(path, { host: tenantHost(restaurant.slug) });
const title = (body: string) => /<title>([^<]*)<\/title>/.exec(body)?.[1];
const h1 = (body: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(body)?.[1];

beforeAll(async () => {
  await resetDb();
}, 120_000);

describe("loyalty pages name the restaurant (V2G-301)", () => {
  it("sign-up page: heading and tab title", async () => {
    const { restaurant } = await restaurantWithProgramme();
    const res = await page(restaurant);
    expect(res.status).toBe(200);
    expect(h1(res.body)).toBe("Gasthaus Probe");
    expect(title(res.body)).toContain("Treuekarte – Gasthaus Probe");
    expect(res.body).not.toContain("Tisch reservieren bei uns");
  });

  it("card page: heading and tab title", async () => {
    const { restaurant, program } = await restaurantWithProgramme();
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Karla", lastName: "Karte", email: uniqueEmail("karte"), phone: "" })
      .returning();
    const [card] = await db
      .insert(schema.loyaltyCards)
      .values({ programId: program.id, guestId: guest.id, cardNumber: `C-${token(3)}`, qrToken: token(24) })
      .returning();
    const res = await page(restaurant, `/loyalty/${card.id}`);
    expect(res.status).toBe(200);
    expect(h1(res.body)).toBe("Gasthaus Probe");
    expect(title(res.body)).toContain("Gasthaus Probe");
    expect(res.body).not.toContain("Tisch reservieren bei uns");
  });
});

describe("further rewards on the sign-up page (V2G-307)", () => {
  it("do not list the main reward a second time", async () => {
    const { restaurant, program } = await restaurantWithProgramme();
    await db.insert(schema.loyaltyRewards).values([
      { programId: program.id, title: "Ein Hauptgericht gratis", kind: "threshold", cost: 10, sortOrder: 0 },
      { programId: program.id, title: "Hausgemachter Apfelstrudel", kind: "threshold", cost: 5, sortOrder: 1 },
    ]);
    const res = await page(restaurant);
    expect(res.body).toContain("Weitere Belohnungen");
    expect(res.body).toContain("Hausgemachter Apfelstrudel");
    // Once as the main reward's title, once in the sentence under it.
    expect(res.body.split("Ein Hauptgericht gratis").length - 1).toBe(
      (await page((await restaurantWithProgramme()).restaurant)).body.split("Ein Hauptgericht gratis").length - 1,
    );
  });

  it("leave the heading out when the main reward was the only row", async () => {
    const { restaurant, program } = await restaurantWithProgramme();
    await db
      .insert(schema.loyaltyRewards)
      .values({ programId: program.id, title: " ein hauptgericht GRATIS ", kind: "threshold", cost: 10 });
    expect((await page(restaurant)).body).not.toContain("Weitere Belohnungen");
  });

  it("keep a reward of the same name at another price", async () => {
    const { restaurant, program } = await restaurantWithProgramme();
    await db
      .insert(schema.loyaltyRewards)
      .values({ programId: program.id, title: "Ein Hauptgericht gratis", kind: "threshold", cost: 20 });
    expect((await page(restaurant)).body).toContain("Weitere Belohnungen");
  });
});

describe("sign-up form", () => {
  it("is offered by an open restaurant, with Platzeo's privacy notice when the restaurant links none (S2GP-4)", async () => {
    const { restaurant } = await restaurantWithProgramme({ privacyUrl: null });
    const res = await page(restaurant);
    expect(res.body).toContain('name="consent"');
    expect(res.body).toContain('data-privacy-note="platzeo"');
    expect(res.body).toContain("/datenschutz");
    expect(res.body).toContain("Gasthaus Probe");
  });

  it("links the restaurant's own privacy policy when it has one", async () => {
    const { restaurant } = await restaurantWithProgramme({ privacyUrl: "https://gasthaus-probe.example/datenschutz" });
    const res = await page(restaurant);
    expect(res.body).toContain('data-privacy-note="restaurant"');
    expect(res.body).toContain('href="https://gasthaus-probe.example/datenschutz"');
  });

  it("is not offered by a locked restaurant; the page says that no cards are issued (S2GP-2)", async () => {
    const { restaurant } = await restaurantWithProgramme();
    await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, restaurant.id));
    const res = await page(restaurant);
    expect(res.body).not.toContain('name="consent"');
    if (res.status === 200) expect(res.body).toContain("Zurzeit geben wir keine neuen Treuekarten aus");
    // What the form's request would have been told.
    const post = await request(`/api/${restaurant.slug}/loyalty/cards`, {
      json: { firstName: "A", lastName: "B", email: uniqueEmail("zu"), consent: true },
    });
    expect(post.status).toBe(404);
  });

  it("is not offered by an archived restaurant", async () => {
    const { restaurant } = await restaurantWithProgramme();
    await db.update(schema.restaurants).set({ status: "archived" }).where(eq(schema.restaurants.id, restaurant.id));
    const res = await page(restaurant);
    expect(res.body).not.toContain('name="consent"');
  });
});

describe("wallet page when no pass can be made (V2G-307)", () => {
  async function walletPage(themeMode: string) {
    const { restaurant, program } = await restaurantWithProgramme({ themeMode });
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Wanda", lastName: "Wallet", email: uniqueEmail("wallet"), phone: "" })
      .returning();
    const [card] = await db
      .insert(schema.loyaltyCards)
      .values({ programId: program.id, guestId: guest.id, cardNumber: `C-${token(3)}`, qrToken: token(24) })
      .returning();
    // The test server has no wallet credentials: the answer is the page.
    return request(`/api/${restaurant.slug}/loyalty/cards/${card.id}/apple.pkpass`);
  }

  it("is dark at a dark restaurant", async () => {
    const res = await walletPage("dark");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain('<meta name="color-scheme" content="dark">');
    expect(res.body).toContain("html,body{background:#121416");
    expect(res.body).not.toContain("@media (prefers-color-scheme: dark)");
  });

  it("follows the device at a restaurant with the automatic theme", async () => {
    const res = await walletPage("auto");
    expect(res.body).toContain('<meta name="color-scheme" content="light dark">');
    expect(res.body).toContain("@media (prefers-color-scheme: dark){html,body{background:#121416");
  });

  it("stays light at a light restaurant", async () => {
    const res = await walletPage("light");
    expect(res.body).toContain('<meta name="color-scheme" content="light">');
    expect(res.body).not.toContain("#121416");
  });

  it("is dark at a dark restaurant for a card that does not exist, too (S2G2-1)", async () => {
    const { restaurant } = await restaurantWithProgramme({ themeMode: "dark" });
    const unknown = "00000000-0000-4000-8000-000000000000";
    for (const wallet of ["apple.pkpass", "google-save"]) {
      const res = await request(`/api/${restaurant.slug}/loyalty/cards/${unknown}/${wallet}`);
      expect(res.status, wallet).toBe(404);
      expect(res.body, wallet).toContain('<meta name="color-scheme" content="dark">');
      expect(res.body, wallet).toContain("html,body{background:#121416");
    }
    // An id that is no id at all gets the same page.
    const junk = await request(`/api/${restaurant.slug}/loyalty/cards/keine-karte/apple.pkpass`);
    expect(junk.status).toBe(404);
    expect(junk.body).toContain('<meta name="color-scheme" content="dark">');
  });
});

describe("wallet buttons of mails sent before the address changed (ACF-04)", () => {
  it("follow the restaurant to its new address while the old one redirects, then answer 404", async () => {
    const { restaurant, program } = await restaurantWithProgramme();
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Uwe", lastName: "Umzug", email: uniqueEmail("umzug"), phone: "" })
      .returning();
    const [card] = await db
      .insert(schema.loyaltyCards)
      .values({ programId: program.id, guestId: guest.id, cardNumber: `C-${token(3)}`, qrToken: token(24) })
      .returning();
    const oldSlug = restaurant.slug;
    const newSlug = `${oldSlug}-neu`;
    await db.update(schema.restaurants).set({ slug: newSlug }).where(eq(schema.restaurants.id, restaurant.id));
    await db.insert(schema.restaurantSlugRedirects).values({
      oldSlug,
      restaurantId: restaurant.id,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    for (const wallet of ["apple.pkpass", "google-save"]) {
      const res = await request(`/api/${oldSlug}/loyalty/cards/${card.id}/${wallet}`, { host: tenantHost(oldSlug) });
      expect(res.status, `${wallet}: ${res.body}`).toBe(307);
      expect(res.location, wallet).toMatch(
        new RegExp(`^https?://${newSlug}\.[^/]+/api/${newSlug}/loyalty/cards/${card.id}/${wallet.replace(".", "\.")}$`),
      );
      // Under the new address the card is found (no wallet keys here: the page that says so).
      const there = await request(`/api/${newSlug}/loyalty/cards/${card.id}/${wallet}`, { host: tenantHost(newSlug) });
      expect(there.body, wallet).not.toContain("nicht gefunden");
    }

    // Once the old address is free, its buttons answer 404 like its pages.
    await db
      .update(schema.restaurantSlugRedirects)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.restaurantSlugRedirects.oldSlug, oldSlug));
    for (const wallet of ["apple.pkpass", "google-save"]) {
      const res = await request(`/api/${oldSlug}/loyalty/cards/${card.id}/${wallet}`, { host: tenantHost(oldSlug) });
      expect(res.status, wallet).toBe(404);
    }
  });
});
