/**
 * Adding a restaurant as an organisation owner (decision B19) and what an
 * owner sees who signed up (decision B18): the entry in the sidebar, the
 * form, the plan's limit, the first steps of the new restaurant up to going
 * live. Every test runs at 1440, 820 and 390 px.
 *
 * The routes behind the pages are checked in
 * tests/api/organisation.api.test.ts. `ORG_SHOTS=<folder>` writes one
 * screenshot per screen and width, for reading by a person.
 */
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueSlug } from "../helpers/env";
import { createPlatformAdmin, type TestUser } from "../helpers/fixtures";
import { giveImpressum } from "../helpers/impressum";
import { billingWorld, type BillingWorld } from "./billing-world";
import { expect, expectNoHorizontalOverflow, loginAs, loginThroughForm, test, type Page } from "./fixtures";

async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.ORG_SHOTS;
  if (!dir) return;
  await page.screenshot({ path: path.resolve(dir, `${name}-${test.info().project.name}.png`), fullPage: true });
}

/** An organisation whose owner signed up: organisation owner, and owner of the first restaurant by membership. */
async function signedUp(
  overrides: Parameters<typeof billingWorld>[0] = {},
  restaurants = 1,
): Promise<BillingWorld & { owner: TestUser }> {
  const world = await billingWorld(overrides, { restaurants });
  await db.update(schema.users).set({ role: "org_owner", orgId: world.org.id }).where(eq(schema.users.id, world.owner.user.id));
  for (const r of world.restaurants.slice(1)) {
    await db.insert(schema.userRestaurants).values({ userId: world.owner.user.id, restaurantId: r.restaurant.id, role: "restaurant_owner" });
  }
  return world;
}

/** On a phone the sidebar is behind the menu button. */
async function openSidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) >= 768) return;
  await page.locator("header button").first().click();
  await expect(page.getByRole("button", { name: "Menü schließen" })).toBeVisible();
}

const sidebar = (page: Page) => page.locator("aside").filter({ has: page.getByTestId("sidebar-role") });
const guide = (page: Page) => page.getByTestId("setup-guide");

test("an owner with one restaurant lands in it and only gains the entry to add another", async ({ page, issues }) => {
  const world = await signedUp({ plan: "pro" });

  await loginThroughForm(page, world.owner.email, world.owner.password);
  await page.waitForURL(/\/admin\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1, name: "Übersicht" })).toBeVisible();

  await openSidebar(page);
  await expect(page.getByTestId("sidebar-role")).toHaveText("Inhaber");
  await expect(sidebar(page).getByRole("link", { name: "Zur Organisation" })).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Restaurant wechseln" })).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: "Restaurant hinzufügen" })).toBeVisible();
  // A restaurant with hours and tables needs no first steps.
  await expect(guide(page)).toHaveCount(0);
  await snap(page, "single-owner-sidebar");

  await sidebar(page).getByRole("link", { name: "Restaurant hinzufügen" }).click();
  await expect(page).toHaveURL(/\/platform\/overview\/add$/);
  await expect(page.getByRole("heading", { level: 1, name: "Restaurant hinzufügen" })).toBeVisible();
  expect(issues.all()).toEqual([]);
});

test("adding a second restaurant on Pro: form, first steps, going live", async ({ page, context, issues }) => {
  const world = await signedUp({ plan: "pro" });
  await loginAs(context, world.owner.email, world.owner.password);

  // From the overview of the organisation.
  await page.goto("/platform/overview");
  await page.getByRole("link", { name: "Restaurant hinzufügen" }).click();
  await expect(page).toHaveURL(/\/platform\/overview\/add$/);
  const form = page.getByTestId("add-restaurant-form");
  await expect(form).toContainText("Ihr Tarif Pro umfasst 2 Restaurants, eines ist angelegt.");
  await expectNoHorizontalOverflow(page);

  // The address follows the name until it is typed.
  const name = `Café Größenwahn ${uniqueSlug("x").replace(/[^a-z0-9]/g, "")}`;
  await form.getByLabel("Name des Restaurants").fill(name);
  const slug = await form.getByLabel("Web-Adresse").inputValue();
  expect(slug).toMatch(/^cafe-groessenwahn-[a-z0-9]+$/);
  await expect(form).toContainText(`${slug}.platzeo.de`);

  // A taken address is said at the field.
  await form.getByLabel("Web-Adresse").fill(world.restaurants[0].restaurant.slug);
  await form.getByRole("button", { name: "Restaurant anlegen" }).click();
  await expect(form.getByText("Diese Web-Adresse ist bereits vergeben.")).toBeVisible();
  await form.getByLabel("Web-Adresse").fill("admin");
  await form.getByRole("button", { name: "Restaurant anlegen" }).click();
  await expect(form.getByText("Diese Adresse ist reserviert")).toBeVisible();
  await snap(page, "add-form-error");

  await form.getByLabel("Web-Adresse").fill(slug);
  await form.getByLabel("Straße und Hausnummer").fill("Am Markt 2");
  await form.getByLabel("Ort").fill("Mainz");
  await form.getByLabel("Telefon").fill("+49 6131 5550100");
  await snap(page, "add-form");
  await form.getByRole("button", { name: "Restaurant anlegen" }).click();

  // The owner is taken into the new restaurant and told what is left to do.
  await page.waitForURL(/\/admin\/dashboard$/);
  await expect(guide(page)).toBeVisible();
  await expect(guide(page).getByRole("heading")).toHaveText("Noch 4 Schritte, bis Gäste online reservieren können"); // M-015: plus the Impressum
  await expect(guide(page).getByRole("link", { name: "Öffnungszeiten eintragen" })).toHaveAttribute("href", "/admin/settings?tab=hours");
  // One step is open at a time; the others open from the row of steps.
  await expect(guide(page).getByRole("link", { name: "Mindestens einen Tisch anlegen" })).toHaveCount(0);
  await guide(page).getByRole("button", { name: "Tische", exact: true }).click();
  await expect(guide(page).getByRole("link", { name: "Mindestens einen Tisch anlegen" })).toHaveAttribute("href", "/admin/settings/tables?new=1");
  await expect(guide(page).getByRole("link", { name: "Öffnungszeiten eintragen" })).toHaveCount(0);
  await guide(page).getByRole("button", { name: "Buchungsseite", exact: true }).click();
  await expect(guide(page)).toContainText("Möglich, sobald Öffnungszeiten, Tische und ein Impressum eingetragen sind");
  await expect(guide(page).getByRole("button", { name: "Buchungsseite einschalten" })).toHaveCount(0);
  await openSidebar(page);
  await expect(sidebar(page)).toContainText(name);
  await expectNoHorizontalOverflow(page);
  await snap(page, "new-restaurant-first-steps");

  const [created] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, slug));
  expect(created).toMatchObject({ orgId: world.org.id, status: "setup", bookingPageActive: false, city: "Mainz" });

  // Hours, a table and an Impressum exist: the last step becomes a button.
  await db.insert(schema.shifts).values({ restaurantId: created.id, dayOfWeek: 4, name: "Abend", startTime: "17:00", endTime: "22:00" });
  await db.insert(schema.tables).values({ restaurantId: created.id, name: "T1", minCapacity: 1, maxCapacity: 4 });
  await giveImpressum(created.id);
  await page.goto("/admin/settings");
  await expect(guide(page).getByRole("heading")).toHaveText("Noch ein Schritt, bis Gäste online reservieren können");
  await expect(guide(page).locator('[data-step="hours"]')).toHaveAttribute("data-done", "true");
  await expect(guide(page).locator('[data-step="tables"]')).toHaveAttribute("data-done", "true");
  await expect(guide(page).locator('[data-step="imprint"]')).toHaveAttribute("data-done", "true");
  await snap(page, "new-restaurant-last-step");
  await guide(page).getByRole("button", { name: "Buchungsseite einschalten" }).click();
  await expect(page.getByTestId("setup-guide-done")).toContainText(`${slug}.platzeo.de`);
  await expect(guide(page)).toHaveCount(0);

  const [live] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, created.id));
  expect(live).toMatchObject({ status: "active", bookingPageActive: true });

  // With two restaurants the owner has the switcher, with the entry in it,
  // and the organisation as a place to go.
  await page.goto("/admin/dashboard");
  await expect(guide(page)).toHaveCount(0);
  await openSidebar(page);
  await expect(sidebar(page).getByRole("link", { name: "Zur Organisation" })).toBeVisible();
  await sidebar(page).getByRole("button", { name: "Restaurant wechseln" }).click();
  await expect(page.getByRole("list", { name: "Ihre Restaurants" }).getByRole("button")).toHaveCount(2);
  await expect(sidebar(page).getByRole("link", { name: "Restaurant hinzufügen" })).toBeVisible();
  await snap(page, "two-restaurants-switcher");
  // The two refused addresses above (409 taken, 400 reserved) are the only
  // failed requests; the browser reports each on the console.
  expect(issues.pageErrors).toEqual([]);
  expect(issues.all().filter((issue) => !/status of (409|400)/.test(issue))).toEqual([]);
  expect(issues.all()).toHaveLength(2);
});

test("at the plan's limit the page explains it and leads to billing", async ({ page, context, issues }) => {
  const world = await signedUp({ plan: "starter" });
  await loginAs(context, world.owner.email, world.owner.password);

  await page.goto("/platform/overview/add");
  const full = page.getByTestId("add-restaurant-limit");
  await expect(full.getByRole("heading", { name: "Ihr Tarif ist ausgeschöpft" })).toBeVisible();
  await expect(full).toContainText("Der Tarif Starter umfasst 1 Restaurant, und eines ist bereits angelegt.");
  await expect(full).toContainText("Für ein weiteres Restaurant brauchen Sie einen höheren Tarif.");
  await expect(page.getByTestId("add-restaurant-form")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, "limit-starter");

  await Promise.all([page.waitForURL(/\/admin\/billing$/), full.getByRole("button", { name: "Zur Abrechnung" }).click()]);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(issues.all()).toEqual([]);
});

test("on the largest plan the page names the support address instead of an upgrade", async ({ page, context }) => {
  const world = await signedUp({ plan: "kette" }, 3);
  await loginAs(context, world.owner.email, world.owner.password);

  await page.goto("/platform/overview/add");
  const full = page.getByTestId("add-restaurant-limit");
  await expect(full).toContainText("Der Tarif Max umfasst 3 Restaurants, und 3 sind bereits angelegt.");
  await expect(full.getByRole("link", { name: "support@platzeo.de" })).toBeVisible();
  await expect(full.getByRole("button", { name: "Zur Abrechnung" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, "limit-max");
});

test("a new signup sees the first steps until hours and a table exist", async ({ page, context }) => {
  // What signup creates (decision B21): a restaurant in setup with the
  // booking page off and nothing in it.
  const world = await signedUp({ billingStatus: "trialing", trialEndsAt: new Date(Date.now() + 10 * 86_400_000) });
  const restaurantId = world.restaurants[0].restaurant.id;
  await db.delete(schema.shifts).where(eq(schema.shifts.restaurantId, restaurantId));
  await db.delete(schema.tables).where(eq(schema.tables.restaurantId, restaurantId));
  await db.update(schema.restaurants).set({ status: "setup", bookingPageActive: false }).where(eq(schema.restaurants.id, restaurantId));
  await loginAs(context, world.owner.email, world.owner.password);

  await page.goto("/admin/dashboard");
  await expect(guide(page).getByRole("heading")).toHaveText("Noch 4 Schritte, bis Gäste online reservieren können"); // M-015: plus the Impressum
  await expect(guide(page).getByRole("list", { name: "Schritte bis zur Buchungsseite" }).getByRole("listitem")).toHaveCount(4); // M-015: plus the Impressum
  await expectNoHorizontalOverflow(page);
  await snap(page, "signup-first-steps");

  // "Ausblenden" puts it away on this browser.
  await guide(page).getByRole("button", { name: "Ausblenden" }).click();
  await expect(guide(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Übersicht" })).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
});

test("the first steps lead to the form and tick a step as soon as it is saved", async ({ page, context }) => {
  const world = await signedUp({ billingStatus: "trialing", trialEndsAt: new Date(Date.now() + 10 * 86_400_000) });
  const restaurantId = world.restaurants[0].restaurant.id;
  await db.delete(schema.tables).where(eq(schema.tables.restaurantId, restaurantId));
  await db.update(schema.restaurants).set({ status: "setup", bookingPageActive: false }).where(eq(schema.restaurants.id, restaurantId));
  await giveImpressum(restaurantId); // M-015: only the table is left
  await loginAs(context, world.owner.email, world.owner.password);

  await page.goto("/admin/dashboard");
  const tablesStep = guide(page).locator('[data-step="tables"]');
  await expect(tablesStep).toHaveAttribute("data-done", "false");

  // The link opens the form for the first table right away.
  await guide(page).getByRole("link", { name: "Mindestens einen Tisch anlegen" }).click();
  const form = page.getByRole("dialog").filter({ hasText: "Neuer Tisch" });
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/settings\/tables$/);
  await form.getByLabel("Name").fill("T1");
  await form.getByRole("button", { name: "Erstellen" }).click();
  await expect(form).toHaveCount(0);

  // Ticked without a reload, and the switch is offered.
  await expect(tablesStep).toHaveAttribute("data-done", "true");
  await expect(guide(page).getByRole("button", { name: "Buchungsseite einschalten" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("the platform lists an organisation without an owner and lets an admin assign one", async ({ page, context }) => {
  // Two restaurants owned by one person who is not an organisation owner:
  // the shape migration 0054 leaves alone.
  const world = await billingWorld({ plan: "pro" }, { restaurants: 2 });
  await db.update(schema.organisations).set({ name: `Ohne Inhaber ${uniqueSlug("o")}` }).where(eq(schema.organisations.id, world.org.id));
  const [org] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, world.org.id));
  const admin = await createPlatformAdmin();
  await loginAs(context, admin.email, admin.password);

  await page.goto("/platform/organisations");
  await page.getByRole("searchbox", { name: "Organisationen suchen" }).fill(org.name);
  const card = page.locator("main").getByText(org.name).first();
  await expect(card).toBeVisible();
  await expect(page.getByTestId("org-no-owner")).toHaveText("Kein Organisationsinhaber");
  await snap(page, "platform-no-owner");

  await page.getByRole("button", { name: `${org.name} öffnen` }).click();
  const section = page.getByTestId("org-owner-section");
  await expect(section).toContainText("Kein Organisationsinhaber.");
  // Choosing a person changes nothing yet (PL-028): the button does, and the
  // sentence under it says what the person gets.
  await section.getByLabel("Inhaber eintragen").selectOption({ value: world.owner.user.id });
  await expect(section).toContainText("erhält damit Inhaberrechte in allen Restaurants dieser Organisation");
  const [untouched] = await db.select().from(schema.users).where(eq(schema.users.id, world.owner.user.id));
  expect(untouched.role).not.toBe("org_owner");
  await section.getByRole("button", { name: "Als Inhaber eintragen" }).click();
  await expect(section).toContainText(world.owner.email);
  await expect(section).not.toContainText("Kein Organisationsinhaber.");
  await snap(page, "platform-owner-assigned");

  const [account] = await db.select().from(schema.users).where(eq(schema.users.id, world.owner.user.id));
  expect(account).toMatchObject({ role: "org_owner", orgId: world.org.id });
  await expect(page.getByTestId("org-no-owner")).toHaveCount(0);
});
