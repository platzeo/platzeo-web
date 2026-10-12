/**
 * The platform's restaurant list, restaurant page and user page in a browser,
 * at 1440, 820 and 390 px (findings PL-002, PL-003, PL-008, PL-011, PL-013,
 * PL-016, PL-017, PL-019, PL-022, PL-026).
 *
 * Browser tests share one database and run side by side, so every test looks
 * for the rows it created and asserts no platform-wide total.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { createBookableRestaurant, createRestaurant, createUser } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const dialog = (page: Page) => page.getByRole("dialog");
const unique = () => Math.random().toString(36).slice(2, 8);

/**
 * An organisation, written directly (tests/helpers/billing.ts loads app code
 * a browser test cannot). Default: active on Starter with a subscription.
 */
async function createOrg(overrides: Partial<typeof schema.organisations.$inferInsert> = {}) {
  const id = unique();
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name: `Testbetrieb ${id}`,
      billingEmail: uniqueEmail("billing"),
      plan: "starter",
      billingStatus: "active",
      trialEndsAt: null,
      stripeCustomerId: `cus_fixture_${id}`,
      stripeSubscriptionId: `sub_fixture_${id}`,
      stripeSubscriptionStatus: "active",
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      ...overrides,
    })
    .returning();
  return org;
}

/** A restaurant guests can book, owned by `orgId`. */
const createOrgRestaurant = (orgId: string, overrides: Partial<typeof schema.restaurants.$inferInsert> = {}) =>
  createBookableRestaurant({ orgId, phone: "+49 30 1234567", ...overrides });

async function asPlatform(context: Parameters<typeof loginAs>[0], role: "platform_admin" | "platform_support" = "platform_admin") {
  const user = await createUser({ role });
  await loginAs(context, user.email, user.password);
  return user;
}

/** With PLATFORM_SHOTS=<folder> the states a test walks through are saved per width. */
async function evidence(page: Page, name: string, fullPage = false): Promise<void> {
  const dir = process.env.PLATFORM_SHOTS;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png`, fullPage });
}

async function status(id: string): Promise<{ status: string; bookingPageActive: boolean }> {
  const [row] = await db
    .select({ status: schema.restaurants.status, bookingPageActive: schema.restaurants.bookingPageActive })
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, id));
  return row;
}

test("restaurant list: the search narrows the list, says when nothing matches, and pages", async ({ page, context, issues }) => {
  const mark = `Suchprobe ${unique()}`;
  const org = await createOrg({ plan: "kette" });
  await createOrgRestaurant(org.id, { name: `${mark} Müllerstube`, city: "Köln" });
  await createOrgRestaurant(org.id, { name: `${mark} Hafenblick`, city: "Kiel" });
  await createRestaurant({ orgId: org.id, name: `${mark} Baustelle`, status: "setup", bookingPageActive: true });
  await asPlatform(context);

  await page.goto("/platform/restaurants");
  const search = page.getByRole("searchbox", { name: "Restaurants suchen" });
  await expect(search).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Typing is enough; no button, no Enter.
  await search.fill(mark);
  const rows = page.getByRole("table", { name: "Restaurants" }).getByRole("row").filter({ hasText: mark });
  await expect(rows).toHaveCount(3);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(page.getByTestId("restaurants-count")).toContainText("3 von");

  // What guests get, next to the status: a restaurant in setup is never "offen".
  const setup = rows.filter({ hasText: "Baustelle" });
  await expect(setup).toContainText("in Einrichtung");
  await expect(setup).toContainText("geschlossen");
  await expect(rows.filter({ hasText: "Müllerstube" })).toContainText("offen");
  await evidence(page, "list-search", true);
  await expectNoHorizontalOverflow(page);

  // Umlauts either way.
  await search.fill(`${mark} muellerstube`);
  await expect(rows).toHaveCount(1);

  await search.fill(`${mark} zzz-nichts`);
  await expect(page.getByTestId("restaurants-empty")).toContainText("Kein Restaurant passt zu");
  await evidence(page, "list-empty");
  await page.getByRole("button", { name: "Alle anzeigen" }).click();
  await expect(page.getByTestId("restaurants-empty")).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]q=/);

  // A reload keeps the search; the filter narrows it further.
  await page.goto(`/platform/restaurants?q=${encodeURIComponent(mark)}&filter=setup`);
  await expect(rows).toHaveCount(1);
  await expect(search).toHaveValue(mark);

  // Paging: more than one page of 25 exists once enough restaurants do.
  for (let i = 0; i < 26; i++) await createRestaurant({ orgId: org.id, name: `${mark} Reihe ${i}` });
  await page.goto(`/platform/restaurants?q=${encodeURIComponent(mark)}`);
  await expect(page.getByTestId("restaurants-page")).toHaveText("Seite 1 von 2");
  await expect(rows).toHaveCount(25);
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByTestId("restaurants-page")).toHaveText("Seite 2 von 2");
  await expect(rows).toHaveCount(4);
  await expect(page).toHaveURL(/[?&]page=2/);
  expect(issues.all()).toEqual([]);
});

test("restaurant page: fits the width, shows the real numbers, and locks only with a reason", async ({ page, context, issues }) => {
  const org = await createOrg({ plan: "pro" });
  const name = `Gasthaus zur langen Probe am Marktplatz ${unique()}`;
  const { restaurant, tables } = await createOrgRestaurant(org.id, { name });
  const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id, orgId: org.id });
  await asPlatform(context);

  await page.goto(`/platform/restaurants/${restaurant.id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page.getByTestId("restaurant-tables")).toHaveText(String(tables.length));
  await expect(page.getByTestId("restaurant-reservations")).toHaveText("0");
  await expect(page.getByTestId("restaurant-booking")).toHaveText("offen");
  await evidence(page, "detail-overview", true);

  // Every tab fits and can be reached.
  for (const tab of ["Einstellungen", "Nutzer", "Abrechnung", "Übersicht"]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await expectNoHorizontalOverflow(page);
  }
  // No status select and no plan select in the form any more.
  await page.getByRole("tab", { name: "Einstellungen" }).click();
  await expect(page.getByLabel("Status")).toHaveCount(0);
  await expect(page.getByText("Der Status wird nicht von Hand gesetzt")).toBeVisible();
  await page.getByRole("tab", { name: "Übersicht" }).click();

  // "Sperren" asks first, says what stops working, and wants a reason.
  const lockButton = page.getByRole("button", { name: "Sperren", exact: true });
  await expect(lockButton).toBeInViewport();
  await lockButton.click();
  await expect(dialog(page)).toContainText("wird sofort gesperrt");
  await expect(dialog(page)).toContainText("Gäste können nicht mehr online buchen");
  expect((await status(restaurant.id)).status).toBe("active");
  await dialog(page).getByRole("button", { name: /sperren$/ }).click();
  // The refusal is inside the dialog, not behind it.
  await expect(dialog(page).getByRole("alert")).toContainText("Bitte geben Sie einen Grund an");
  expect((await status(restaurant.id)).status).toBe("active");

  const reason = "Prüfung der Betreiberdaten läuft.";
  await dialog(page).getByRole("textbox").fill(reason);
  await evidence(page, "detail-lock-dialog");
  await dialog(page).getByRole("button", { name: /sperren$/ }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("lock-notice")).toContainText(reason);
  await expect(page.getByTestId("restaurant-status")).toHaveText("gesperrt");
  await expect(page.getByTestId("restaurant-booking")).toContainText("von der Plattform gesperrt");
  expect((await status(restaurant.id)).status).toBe("suspended");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "detail-locked", true);

  // The owner reads the reason on the page that replaces the admin.
  const ownerContext = await page.context().browser()!.newContext({ viewport: page.viewportSize()! });
  await loginAs(ownerContext, owner.email, owner.password);
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto("/admin/dashboard");
  await expect(ownerPage.getByRole("heading", { level: 1 })).toContainText("ist gesperrt");
  await expect(ownerPage.getByTestId("lock-reason")).toContainText(reason);
  await expectNoHorizontalOverflow(ownerPage);
  await ownerPage.screenshot({ path: test.info().outputPath("owner-locked.png") });
  await ownerContext.close();

  // "Reaktivieren" asks as well and can be reached at every width.
  const unlockButton = page.getByRole("button", { name: "Reaktivieren", exact: true });
  await expect(unlockButton).toBeInViewport();
  await unlockButton.click();
  await expect(dialog(page)).toContainText("wird wieder freigegeben");
  expect((await status(restaurant.id)).status).toBe("suspended");
  await dialog(page).getByRole("button", { name: /reaktivieren$/ }).click();
  await expect(page.getByTestId("lock-notice")).toHaveCount(0);
  await expect(page.getByTestId("restaurant-status")).toHaveText("aktiv");
  expect(await status(restaurant.id)).toEqual({ status: "active", bookingPageActive: true });
  expect(issues.all()).toEqual([]);
});

test("restaurant page: a restaurant locked in setup returns to setup, and support sees no switches", async ({ page, context, browser }) => {
  const org = await createOrg({ plan: "pro" });
  const restaurant = await createRestaurant({ orgId: org.id, name: `Baustelle ${unique()}`, status: "setup", bookingPageActive: false });
  await asPlatform(context);

  await page.goto(`/platform/restaurants/${restaurant.id}`);
  await expect(page.getByTestId("setup-notice")).toContainText("Es fehlen noch: Öffnungszeiten und ein Tisch");
  await expect(page.getByTestId("restaurant-booking")).toContainText("geschlossen: in Einrichtung");
  await page.getByRole("button", { name: "Sperren", exact: true }).click();
  await dialog(page).getByRole("textbox").fill("Adresse wird geprüft.");
  await dialog(page).getByRole("button", { name: /sperren$/ }).click();
  await expect(page.getByTestId("lock-notice")).toBeVisible();

  await page.getByRole("button", { name: "Reaktivieren", exact: true }).click();
  await expect(dialog(page)).toContainText("kehrt dorthin zurück");
  await dialog(page).getByRole("button", { name: /reaktivieren$/ }).click();
  await expect(page.getByTestId("setup-notice")).toBeVisible();
  await expect(page.getByTestId("restaurant-status")).toHaveText("in Einrichtung");
  // It used to come back "active" with a calendar and nothing to book.
  expect(await status(restaurant.id)).toEqual({ status: "setup", bookingPageActive: false });

  // Read-only support: the page without the buttons the server would refuse.
  const supportContext = await browser.newContext({ viewport: page.viewportSize()! });
  const support = await createUser({ role: "platform_support" });
  await loginAs(supportContext, support.email, support.password);
  const supportPage = await supportContext.newPage();
  await supportPage.goto(`/platform/restaurants/${restaurant.id}`);
  await expect(supportPage.getByTestId("setup-notice")).toBeVisible();
  await expect(supportPage.getByRole("button", { name: "Sperren", exact: true })).toHaveCount(0);
  await expect(supportPage.getByRole("button", { name: "Restaurant-Admin öffnen" })).toBeVisible();
  await supportPage.getByRole("tab", { name: "Einstellungen" }).click();
  await expect(supportPage.getByRole("button", { name: "Änderungen speichern" })).toHaveCount(0);
  await expectNoHorizontalOverflow(supportPage);
  await supportContext.close();
});

test("user page: shows the role above the restaurants apart from the role in each restaurant", async ({ page, context, issues }) => {
  const id = unique();
  const org = await createOrg({ plan: "pro", name: `Rollenprobe ${id} GmbH` });
  const first = (await createOrgRestaurant(org.id, { name: `Erstes Haus ${id}` })).restaurant;
  const second = (await createOrgRestaurant(org.id, { name: `Zweites Haus ${id}` })).restaurant;
  const [custom] = await db
    .insert(schema.customRoles)
    .values({ restaurantId: second.id, name: `Schichtleitung ${id}`, permissions: ["reservations.read"] })
    .returning();
  // Account role "manager", membership "accountant": two different things.
  const person = await createUser({ role: "manager", orgId: org.id, firstName: "Birgit", lastName: `Buchner${id}` });
  await db.insert(schema.userRestaurants).values({ userId: person.user.id, restaurantId: first.id, role: "accountant" });
  const boss = await createUser({ role: "org_owner", orgId: org.id, firstName: "Gerd", lastName: `Gruppe${id}` });
  await asPlatform(context);

  await page.goto("/platform/users");
  const search = page.getByRole("searchbox", { name: "Nutzer suchen" });
  await search.fill(`Rollenprobe ${id}`);
  const table = page.getByRole("table", { name: "Konten" });
  const rowOf = (lastName: string) => table.getByRole("row").filter({ hasText: lastName });
  await expect(rowOf(`Buchner${id}`)).toHaveCount(1);
  await expectNoHorizontalOverflow(page);

  // German names, each kind of role in its own place, nothing cut off.
  await expect(rowOf(`Buchner${id}`).getByTestId("account-level")).toHaveText("keine");
  await expect(rowOf(`Buchner${id}`).getByTestId("membership-roles")).toHaveText(`Erstes Haus ${id}: Buchhaltung`);
  await expect(rowOf(`Gruppe${id}`).getByTestId("account-level")).toHaveText("Organisationsinhaber");
  // No raw role key anywhere in the two role cells.
  await expect(rowOf(`Buchner${id}`).getByTestId("membership-roles")).not.toContainText(/accountant|manager/i);
  await expect(rowOf(`Buchner${id}`)).toContainText(person.email);
  await evidence(page, "users-list", true);

  await rowOf(`Buchner${id}`).getByRole("button", { name: /öffnen$/ }).click();
  const account = dialog(page).getByTestId("account-section");
  const memberships = dialog(page).getByTestId("membership-section");
  await expect(account.getByLabel("Rolle auf Konto-Ebene")).toHaveValue("none");
  // The role in the restaurant offers every built-in role, in German.
  const roleSelect = memberships.getByLabel(`Rolle in Erstes Haus ${id}`);
  await expect(roleSelect).toHaveValue("role:accountant");
  await expect(roleSelect.locator("option")).toHaveText(["Inhaber", "Manager", "Empfang", "Buchhaltung", "Service", "Nur ansehen"]);
  await evidence(page, "users-dialog");

  // Changing the role in the restaurant changes the membership, not the account.
  await roleSelect.selectOption("role:service");
  await expect(dialog(page).getByRole("status")).toContainText("Die Rolle in Erstes Haus");
  const membership = async (restaurantId: string) =>
    (await db.select().from(schema.userRestaurants).where(eq(schema.userRestaurants.userId, person.user.id))).find((m) => m.restaurantId === restaurantId);
  expect((await membership(first.id))?.role).toBe("service");
  const account1 = (await db.select().from(schema.users).where(eq(schema.users.id, person.user.id)))[0];
  expect(account1.role).toBe("manager");

  // Attaching asks for the role there and offers the restaurant's own roles.
  await memberships.getByLabel("Restaurant zuordnen").selectOption(second.id);
  const attachRole = memberships.getByLabel("Rolle dort");
  await expect(attachRole.locator("option")).toContainText([`Schichtleitung ${id}`]);
  await expect(attachRole).toHaveValue("role:host");
  expect(await membership(second.id)).toBeUndefined(); // choosing a restaurant attaches nothing yet
  await attachRole.selectOption(`custom:${custom.id}`);
  await memberships.getByRole("button", { name: "Zuordnen" }).click();
  await expect(memberships.getByLabel(`Rolle in Zweites Haus ${id}`)).toHaveValue(`custom:${custom.id}`);
  expect(await membership(second.id)).toMatchObject({ customRoleId: custom.id });

  // "Entfernen" asks first.
  await memberships.getByRole("button", { name: "Entfernen" }).first().click();
  await expect(memberships).toContainText("verliert den Zugang zu");
  expect(await membership(first.id)).toBeDefined();
  await memberships.getByRole("button", { name: /^Aus .* entfernen$/ }).click();
  await expect(memberships.getByLabel(`Rolle in Erstes Haus ${id}`)).toHaveCount(0);
  expect(await membership(first.id)).toBeUndefined();

  // The role above the restaurants is edited where it lives.
  await account.getByLabel("Rolle auf Konto-Ebene").selectOption("org_owner");
  await account.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog(page).getByRole("status")).toContainText("Änderungen gespeichert");
  const account2 = (await db.select().from(schema.users).where(eq(schema.users.id, person.user.id)))[0];
  expect(account2.role).toBe("org_owner");
  // … and the role in the restaurant stayed what it was.
  expect(await membership(second.id)).toMatchObject({ customRoleId: custom.id });
  await expectNoHorizontalOverflow(page);
  expect(boss.user.id).toBeTruthy();
  expect(issues.all()).toEqual([]);
});

test("user page: an organisation owner invites into a team and learns nothing about the address", async ({ page, context }) => {
  const id = unique();
  const org = await createOrg({ plan: "pro" });
  const house = (await createOrgRestaurant(org.id, { name: `Einladehaus ${id}` })).restaurant;
  const boss = await createUser({ role: "org_owner", orgId: org.id });
  const stranger = await createUser({ role: "host", orgId: (await createOrg()).id });
  await loginAs(context, boss.email, boss.password);

  await page.goto("/platform/users");
  for (const email of [stranger.email, `neu.${id}@example.com`]) {
    await page.getByRole("button", { name: "Nutzer einladen" }).click();
    // No choice of a role above the restaurants for an organisation owner.
    await expect(dialog(page).getByText("Als Konto mit einer Rolle auf Konto-Ebene")).toHaveCount(0);
    await dialog(page).getByLabel("Vorname").fill("Nora");
    await dialog(page).getByLabel("Nachname").fill("Neu");
    await dialog(page).getByLabel("E-Mail").fill(email);
    await dialog(page).getByLabel("Restaurant", { exact: true }).selectOption(house.id);
    await dialog(page).getByLabel("Rolle im Restaurant").selectOption("role:service");
    await dialog(page).getByRole("button", { name: "Einladung senden" }).click();
    await expect(dialog(page)).toHaveCount(0);
    // The same sentence for an address with an account and one without.
    await expect(page.getByRole("status")).toContainText(`Einladung an ${email} gesendet. Die Person gehört zum Team von Einladehaus ${id}, sobald sie die Einladung angenommen hat.`);
  }
  const invitations = page.getByRole("table", { name: "Einladungen" });
  await expect(invitations.getByRole("row").filter({ hasText: stranger.email })).toContainText("Service");
  await expect(invitations.getByTestId("invitation-state")).toHaveText(["offen", "offen"]);
  await expectNoHorizontalOverflow(page);
  await evidence(page, "users-invitations", true);

  await invitations.getByRole("row").filter({ hasText: stranger.email }).getByRole("button", { name: "Zurückziehen" }).click();
  await expect(invitations.getByTestId("invitation-state")).toHaveCount(1);
});

test("organisations: a refusal shows inside the dialog, and nothing is offered that cannot work", async ({ page, context }) => {
  const id = unique();
  const org = await createOrg({ plan: "pro", name: `Dialogprobe ${id} GmbH` }); // with a running subscription
  await createOrgRestaurant(org.id, { name: `Stammhaus ${id}` });
  await asPlatform(context);

  await page.goto("/platform/organisations");
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Organisation erstellen" }).click();
  await dialog(page).getByLabel("Name").fill(`Neue ${id} GmbH`);
  await dialog(page).getByLabel("Rechnungs-E-Mail").fill("keine-adresse");
  await dialog(page).getByRole("button", { name: "Erstellen" }).click();
  // The message is in the dialog, at the field and above the buttons.
  await expect(dialog(page)).toContainText("Bitte geben Sie eine gültige Rechnungs-E-Mail-Adresse an.");
  await evidence(page, "org-create-error");
  await dialog(page).getByRole("button", { name: "Abbrechen" }).click();

  await page.getByRole("searchbox", { name: "Organisationen suchen" }).fill(`Dialogprobe ${id}`);
  await page.getByRole("button", { name: `Dialogprobe ${id} GmbH öffnen` }).click();
  // With a subscription the plan is not a field; a restaurant has no "Entfernen"; deleting says why not.
  await expect(dialog(page).getByTestId("org-plan-follows-subscription")).toContainText("Der Tarif folgt dem Abonnement");
  await expect(dialog(page).getByLabel("Tarif")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: "Entfernen" })).toHaveCount(0);
  // Restaurants go along with a deletion (S3PR-06); only the subscription blocks it.
  await expect(dialog(page).getByTestId("org-delete-blocked")).toContainText("erst, wenn das laufende Abonnement beendet ist");
  await expect(dialog(page).getByRole("button", { name: "Löschen" })).toHaveCount(0);
  await expect(dialog(page).getByRole("link", { name: `Stammhaus ${id}` })).toBeVisible();
  await evidence(page, "org-dialog", true);

  // A refused save is said inside the dialog.
  await dialog(page).getByLabel("Rechnungs-E-Mail").fill("auch-keine");
  await dialog(page).getByRole("button", { name: "Speichern" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Rechnungs-E-Mail");
  await expectNoHorizontalOverflow(page);
});

test("billing: an organisation with a running subscription cannot be exempted, and the dialog says what to do", async ({ page, context }) => {
  const id = unique();
  const org = await createOrg({ plan: "pro", name: `Freistellprobe ${id} GmbH`, currentPeriodEnd: new Date(Date.now() + 9 * 86_400_000) });
  await createOrgRestaurant(org.id);
  await asPlatform(context);

  await page.goto(`/platform/billing?org=${org.id}`);
  const row = page.locator(`#org-${org.id}`);
  await expect(row).toContainText("Freistellen lässt sich die Organisation erst, wenn ihr Abonnement beendet ist");
  await row.getByRole("button", { name: "Freistellen", exact: true }).click();
  await expect(dialog(page).getByTestId("exempt-blocked")).toContainText("Solange es läuft, wird es weiter abgebucht");
  await expect(dialog(page).getByTestId("exempt-blocked")).toContainText("kündigt das Abonnement im Restaurant unter „Abrechnung“");
  // Nothing to confirm: only a way out.
  await expect(dialog(page).getByRole("button", { name: "Freistellen" })).toHaveCount(0);
  await evidence(page, "billing-exempt-blocked");
  await dialog(page).getByRole("button", { name: "Schließen" }).last().click();
  const [stored] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, org.id));
  expect(stored.billingExempt).toBe(false);
  // No trial form for an organisation that is not on its trial.
  await expect(row.getByRole("button", { name: "Testphase festlegen" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(uniqueSlug("x")).toBeTruthy();
});
