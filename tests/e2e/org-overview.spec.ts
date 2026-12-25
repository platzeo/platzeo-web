/**
 * The landing page of an organisation owner (/platform/overview): the
 * locations side by side or stacked, plan and quota, the team, and the way
 * from there into a restaurant. Every test runs at 1440, 820 and 390 px.
 *
 * Browser tests share one database, so every test builds its own
 * organisation. The exact numbers of the API behind the page are checked in
 * tests/api/org-overview.api.test.ts.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createUser, type TestUser } from "../helpers/fixtures";
import { todayStr } from "@/lib/dates";
import { billingWorld, type BillingWorld } from "./billing-world";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

type ReservationStatus = (typeof schema.reservationStatusEnum.enumValues)[number];

const locations = (page: Page) => page.getByTestId("org-location");
const location = (page: Page, slug: string) => page.locator(`[data-testid="org-location"][data-slug="${slug}"]`);
const plan = (page: Page) => page.getByTestId("org-plan");
const team = (page: Page) => page.getByTestId("org-team");

async function reserve(restaurantId: string, rows: Array<[ReservationStatus, number]>): Promise<void> {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Greta", lastName: "Gast", email: uniqueEmail("guest") })
    .returning();
  await db.insert(schema.reservations).values(
    rows.map(([status, partySize]) => ({
      restaurantId,
      guestId: guest.id,
      date: todayStr(),
      time: "19:00",
      partySize,
      status,
    })),
  );
}

async function emptyOrganisation(overrides: Parameters<typeof billingWorld>[0]): Promise<BillingWorld> {
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name: `Leerstand ${Math.random().toString(36).slice(2, 10)}`,
      billingEmail: uniqueEmail("billing"),
      plan: "starter",
      ...overrides,
    })
    .returning();
  // Nobody but the organisation owner; `owner` only fills the shape.
  return { org, restaurants: [], owner: await createUser({ role: "host" }) };
}

/** An organisation with named restaurants and an organisation owner. */
async function organisation(
  names: string[],
  overrides: Parameters<typeof billingWorld>[0] = {},
  usage?: { used?: number; overage?: number },
  monthsOver?: number,
): Promise<BillingWorld & { orgOwner: TestUser }> {
  // billingWorld needs a restaurant for its owner; an empty organisation is
  // written directly.
  const world: BillingWorld =
    names.length > 0
      ? await billingWorld(overrides, { restaurants: names.length, usage, monthsOver })
      : await emptyOrganisation(overrides);
  for (const [i, name] of names.entries()) {
    const row = world.restaurants[i].restaurant;
    await db.update(schema.restaurants).set({ name, city: "Mainz" }).where(eq(schema.restaurants.id, row.id));
    row.name = name;
  }
  const orgOwner = await createUser({
    role: "org_owner",
    orgId: world.org.id,
    firstName: "Olga",
    lastName: "Oben",
  });
  return { ...world, orgOwner };
}

async function openOverview(page: Page): Promise<void> {
  await page.goto("/platform/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Übersicht" })).toBeVisible();
  await expect(plan(page)).toBeVisible();
}

const activeRestaurant = (page: Page) =>
  page.evaluate(async () => {
    const res = await fetch("/api/admin/me", { credentials: "include" });
    const body = (await res.json()) as { restaurant?: { id: string } | null; via?: string | null };
    return { id: body.restaurant?.id ?? null, via: body.via ?? null };
  });

test("three locations: side by side on a wide screen, stacked on a narrow one", { tag: "@phone" }, async ({ page, context, issues }) => {
  const world = await organisation(
    ["Gasthaus Zur Alten Brücke", "Weinstube Am Markt", "Biergarten Am Langen Waldsee Und Am Ufer"],
    { plan: "kette" },
  );
  const [first, second, third] = world.restaurants.map((r) => r.restaurant);
  await reserve(first.id, [["confirmed", 2], ["confirmed", 4], ["seated", 3], ["pending", 5], ["cancelled", 6]]);
  await reserve(second.id, [["confirmed", 2]]);
  await db.update(schema.restaurants).set({ bookingPageActive: false }).where(eq(schema.restaurants.id, third.id));
  const manager = await createUser({ role: "manager", restaurantId: second.id, firstName: "Mira", lastName: "Mittag" });
  await db.insert(schema.userRestaurants).values({ userId: manager.user.id, restaurantId: first.id, role: "host" });

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);

  await expect(page.getByRole("heading", { name: "Standorte heute" })).toBeVisible();
  await expect(locations(page)).toHaveCount(3);
  await expect(page.getByText(world.org.name)).toBeVisible();

  // The numbers as text.
  const a = location(page, first.slug);
  await expect(a.getByRole("heading", { name: first.name })).toBeVisible();
  await expect(a.locator("dl")).toHaveText(/Reservierungen\s*4\s*Gäste\s*14\s*Offene Anfragen, ab heute\s*1/);
  await expect(a).toContainText("2 bestätigt, 1 angefragt, 1 am Tisch. Nicht mitgezählt: 1 storniert.");
  await expect(a).toContainText("Buchungsseite geöffnet");
  await expect(location(page, second.slug).locator("dl")).toHaveText(/Reservierungen\s*1\s*Gäste\s*2\s*Offene Anfragen, ab heute\s*0/);
  const c = location(page, third.slug);
  await expect(c).toContainText("Heute keine Reservierungen.");
  await expect(c).toContainText("Buchungsseite geschlossen: im Restaurant abgeschaltet");

  // The comparison names every location and writes each value.
  const chart = page.locator("figure", { hasText: "Gäste heute im Vergleich" });
  await expect(chart.locator("li")).toHaveCount(3);
  await expect(chart.getByRole("img", { name: `${first.name}: 14 Gäste` })).toBeVisible();
  await expect(chart.locator("li").nth(2)).toContainText("0");

  // Layout: one row on the desktop, one column on tablet and phone.
  const boxes = await Promise.all([0, 1, 2].map(async (i) => (await locations(page).nth(i).boundingBox())!));
  if (test.info().project.name === "desktop") {
    expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2);
    expect(Math.abs(boxes[1].y - boxes[2].y)).toBeLessThan(2);
    expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width - 1);
    expect(boxes[2].x).toBeGreaterThan(boxes[1].x + boxes[1].width - 1);
  } else {
    expect(Math.abs(boxes[0].x - boxes[1].x)).toBeLessThan(2);
    expect(boxes[1].y).toBeGreaterThan(boxes[0].y + boxes[0].height - 1);
    expect(boxes[2].y).toBeGreaterThan(boxes[1].y + boxes[1].height - 1);
  }

  // Plan: Max has no monthly limit, so there is no meter.
  await expect(plan(page)).toContainText("Max");
  await expect(plan(page)).toContainText("Der Tarif Max hat kein Monatslimit.");
  await expect(plan(page)).toContainText("3 von 3 Restaurants des Tarifs genutzt.");
  await expect(plan(page).getByRole("img")).toHaveCount(0);
  await expect(plan(page).getByRole("button", { name: "Abrechnung öffnen" })).toBeVisible();

  // Team: the owner for all locations, the manager with a role per location.
  await expect(team(page)).toContainText("Olga Oben");
  await expect(team(page)).toContainText("Organisationsinhaber, alle Standorte");
  // The table (wide) and the list (narrow) are both in the page; one shows.
  await expect(team(page).getByText("Mira Mittag").locator("visible=true")).toHaveCount(1);
  await expect(team(page).getByText(manager.email).locator("visible=true")).toHaveCount(1);
  await expect(team(page)).toContainText("Manager");
  await expect(team(page)).toContainText("Empfang");

  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("switching into a location lands on that restaurant's dashboard", async ({ page, context, issues }) => {
  const world = await organisation(["Haus am Hafen", "Haus am Berg"], { plan: "pro" });
  const [first, second] = world.restaurants.map((r) => r.restaurant);
  await reserve(second.id, [["confirmed", 3]]);

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);
  // No restaurant is active yet: the owner has no membership.
  expect(await activeRestaurant(page)).toEqual({ id: null, via: null });

  await page.getByRole("button", { name: `Restaurant öffnen: ${second.name}` }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1, name: "Übersicht" })).toBeVisible();
  expect(await activeRestaurant(page)).toEqual({ id: second.id, via: "organisation" });
  // The dashboard is the one of that restaurant: its booking link, its day.
  await expect(page.locator("main")).toContainText(second.slug);
  await expect(page.locator("main")).not.toContainText(first.slug);
  await expect(page.locator("main")).toContainText("3 Personen");

  // And back, into the other one.
  await page.goto("/platform/overview");
  await page.getByRole("button", { name: `Restaurant öffnen: ${first.name}` }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await expect(page.locator("main")).toContainText(first.slug);
  expect(await activeRestaurant(page)).toEqual({ id: first.id, via: "organisation" });

  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("the quota meter, and billing opens in the oldest restaurant", async ({ page, context }) => {
  const world = await organisation(["Altes Haus", "Neues Haus"], { plan: "pro" }, { used: 190 });
  const [oldest] = world.restaurants.map((r) => r.restaurant);

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);

  await expect(plan(page)).toContainText("Pro");
  await expect(plan(page)).toContainText("Aktiv");
  await expect(plan(page).getByRole("img", { name: "190 von 200 Online-Reservierungen genutzt" })).toBeVisible();
  await expect(plan(page)).toContainText(/190 von 200 Online-Reservierungen im \S+ \d{4} genutzt, gezählt über alle Standorte\./);
  await expect(plan(page)).toContainText(/Noch 10 frei\. Das Kontingent beginnt am 1\. \S+ neu\./);
  await expect(plan(page)).toContainText("2 von 2 Restaurants des Tarifs genutzt.");
  await expectNoHorizontalOverflow(page);

  await plan(page).getByRole("button", { name: "Abrechnung öffnen" }).click();
  await expect(page).toHaveURL(/\/admin\/billing$/);
  expect(await activeRestaurant(page)).toEqual({ id: oldest.id, via: "organisation" });
});

test("a location locked by the platform cannot be opened, and billing opens in the other one", async ({ page, context, issues }) => {
  const world = await organisation(["Gesperrtes Haus", "Offenes Haus"], { plan: "pro" });
  const [locked, open] = world.restaurants.map((r) => r.restaurant);
  await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, locked.id));

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);

  const a = location(page, locked.slug);
  await expect(a).toContainText("Buchungsseite geschlossen: von Platzeo gesperrt");
  await expect(a).toContainText("Auch der Zugang zum Restaurant ist gesperrt.");
  await expect(a.getByRole("link", { name: "support@platzeo.de" })).toBeVisible();
  await expect(a.getByRole("button")).toHaveCount(0);
  await expect(location(page, open.slug).getByRole("button", { name: `Restaurant öffnen: ${open.name}` })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);

  await plan(page).getByRole("button", { name: "Abrechnung öffnen" }).click();
  await expect(page).toHaveURL(/\/admin\/billing$/);
  expect(await activeRestaurant(page)).toEqual({ id: open.id, via: "organisation" });
});

test("one restaurant: a useful page, not half a comparison", async ({ page, context, issues }) => {
  const world = await organisation(["Einziges Haus"], { plan: "pro" }, { used: 12 });
  const [only] = world.restaurants.map((r) => r.restaurant);
  await reserve(only.id, [["confirmed", 4], ["pending", 2]]);

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);

  await expect(page.getByRole("heading", { name: "Ihr Restaurant heute" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Standorte heute" })).toHaveCount(0);
  await expect(locations(page)).toHaveCount(1);
  await expect(locations(page).locator("dl")).toHaveText(/Reservierungen\s*2\s*Gäste\s*6\s*Offene Anfragen, ab heute\s*1/);
  await expect(page.getByText("Gäste heute im Vergleich")).toHaveCount(0);
  await expect(plan(page)).toContainText("1 von 2 Restaurants des Tarifs genutzt.");
  await expect(plan(page)).not.toContainText("alle Standorte");
  // The team is a plain list of people and roles, without location columns.
  await expect(team(page).locator("table")).toHaveCount(0);
  await expect(team(page)).toContainText("Wer in Ihrer Organisation welche Rolle hat.");
  await expect(team(page)).toContainText("Organisationsinhaber");
  await expect(team(page)).toContainText("Inhaber");

  await page.getByRole("button", { name: `Restaurant öffnen: ${only.name}` }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  expect(await activeRestaurant(page)).toEqual({ id: only.id, via: "organisation" });

  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("no restaurant yet: the page says so and still shows the plan", async ({ page, context, issues }) => {
  const world = await organisation([], { billingStatus: "trialing", trialEndsAt: new Date(Date.now() + 9 * 86_400_000) });

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);
  await openOverview(page);

  await expect(page.getByRole("heading", { name: "Noch kein Restaurant" })).toBeVisible();
  await expect(locations(page)).toHaveCount(0);
  await expect(page.getByText("Gäste heute im Vergleich")).toHaveCount(0);
  // The owner adds the first restaurant from here (decision B19).
  await expect(page.getByRole("link", { name: "Restaurant anlegen" })).toHaveAttribute("href", "/platform/overview/add");
  await expect(plan(page)).toContainText("Starter");
  await expect(plan(page)).toContainText(/Testphase bis \d{2}\.\d{2}\.\d{4}/);
  await expect(plan(page)).toContainText("0 von 1 Restaurant des Tarifs genutzt.");
  await expect(plan(page).getByRole("button", { name: "Abrechnung öffnen" })).toHaveCount(0);
  await expect(team(page)).toContainText("Olga Oben");

  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("quota used up, above the limit, pack credits and a paused organisation in plain words", async ({ page, context, issues }) => {
  const world = await organisation(["Haus am Fluss", "Haus am Wald"], { plan: "pro" }, { used: 200, overage: 40 }, 2);
  const orgId = world.org.id;
  const setOrg = (values: Partial<typeof schema.organisations.$inferInsert>) =>
    db.update(schema.organisations).set(values).where(eq(schema.organisations.id, orgId));
  const setUsage = (values: { used?: number; packUsed?: number; overage?: number }) =>
    db.update(schema.billingPeriods).set(values).where(eq(schema.billingPeriods.orgId, orgId));

  await loginAs(context, world.orgOwner.email, world.orgOwner.password);

  // Nothing left: every booking page is closed, and the page says until when.
  await openOverview(page);
  await expect(locations(page).nth(0)).toContainText("Buchungsseite geschlossen: Monatskontingent aufgebraucht");
  await expect(locations(page).nth(1)).toContainText("Buchungsseite geschlossen: Monatskontingent aufgebraucht");
  await expect(plan(page)).toContainText(/240 von 200 Online-Reservierungen im \S+ \d{4} genutzt/);
  await expect(plan(page)).toContainText(
    /Das Kontingent reicht seit mehr als zwei Monaten nicht: Die Online-Buchung ist für alle Standorte bis zum 1\. \S+ geschlossen\./,
  );
  await expectNoHorizontalOverflow(page);
  await test.info().attach("stopped", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  // A few are still let through: open, with the count.
  await setUsage({ overage: 4 });
  await openOverview(page);
  await expect(locations(page).nth(0)).toContainText("Buchungsseite geöffnet");
  await expect(plan(page)).toContainText(/Noch 36 Online-Reservierungen, dann ist die Online-Buchung für alle Standorte bis zum 1\. \S+ geschlossen\./);

  // Pack credits come first.
  await setUsage({ overage: 0, packUsed: 12 });
  await setOrg({ packCredits: 38 });
  await openOverview(page);
  await expect(plan(page)).toContainText(
    "Weitere Buchungen gehen vom Zusatzguthaben ab: noch 38 Reservierungen, 12 in diesem Monat verbraucht.",
  );
  await expect(locations(page).nth(1)).toContainText("Buchungsseite geöffnet");

  // Paused: closed everywhere, the reason in words, no meter.
  await setOrg({ billingStatus: "paused", pausedAt: new Date(Date.now() - 86_400_000), pausedReason: "subscription_ended" });
  await openOverview(page);
  await expect(locations(page).nth(0)).toContainText("Buchungsseite geschlossen: Abonnement pausiert");
  await expect(plan(page)).toContainText("Pausiert");
  await expect(plan(page)).toContainText("Das Abonnement ist beendet. Die Online-Buchung ist für alle Standorte geschlossen");
  await expect(plan(page)).toContainText("Die Online-Buchung ist pausiert, es wird nichts gezählt.");
  await expect(plan(page)).toContainText("Zusatzguthaben: 38 Reservierungen. Es verfällt nicht.");
  await expect(plan(page).getByRole("img")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await test.info().attach("paused", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  expect(issues.all()).toEqual([]);
});
