/**
 * The admin shell per role: what the sidebar offers, where a page that is
 * not allowed leads, the restaurant switcher, the pages for "no restaurant",
 * "lost" and "locked", entering from the organisation and from the platform,
 * and the password field of the account form.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { DEFAULT_PASSWORD, createRestaurant, createUser } from "../helpers/fixtures";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { addMember, createOrganisation } from "../helpers/roles";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";
import { snap } from "./access-snap";
import type { MembershipRole } from "@/lib/permissions/roles";

const ALL_NAV = [
  "Dashboard",
  "Kalender",
  "Reservierungen",
  "Veranstaltungen",
  "Aktivitäten",
  "Tische",
  "Gäste",
  "Analytics",
  "Buchungsseite",
  "Treueprogramm",
  "Webhooks",
  "Staff App",
  "Abrechnung",
  "Einstellungen",
];

/** What each role is offered, and where it lands after the login. */
const ROLES: Array<{
  role: MembershipRole;
  label: string;
  nav: string[];
  home: string;
  settings: string[];
}> = [
  {
    role: "restaurant_owner",
    label: "Inhaber",
    nav: ALL_NAV,
    home: "/admin/dashboard",
    // Both hold `settings.profile` (the notification mails) and
    // `integrations.oauth.authorize` (connected applications). Only the
    // owner holds `settings.export`, the data export (S3PR-05).
    settings: ["Profil", "Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Tische & Raumplan", "Team", "Rollen", "API-Schlüssel", "Anwendungen", "Datenexport", "Mein Konto"],
  },
  {
    role: "manager",
    label: "Manager",
    nav: ALL_NAV.filter((n) => n !== "Abrechnung"),
    home: "/admin/dashboard",
    // Both hold `settings.profile` (the notification mails) and
    // `integrations.oauth.authorize` (connected applications).
    settings: ["Profil", "Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Tische & Raumplan", "Team", "Rollen", "API-Schlüssel", "Anwendungen", "Mein Konto"],
  },
  {
    role: "host",
    label: "Empfang",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Veranstaltungen", "Aktivitäten", "Tische", "Gäste", "Analytics", "Treueprogramm", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Mein Konto"],
  },
  {
    role: "service",
    label: "Service",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Tische", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Mein Konto"],
  },
  {
    role: "viewer",
    label: "Nur ansehen",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Tische", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Mein Konto"],
  },
  {
    role: "accountant",
    label: "Buchhaltung",
    nav: ["Analytics", "Abrechnung", "Einstellungen"],
    home: "/admin/analytics",
    settings: ["Mein Konto"],
  },
];

async function world() {
  const org = await createOrganisation("Wirtshausgruppe Testbetrieb GmbH");
  const restaurant = await createRestaurant({
    orgId: org.id,
    name: "Gasthaus Zur Alten Mühle am Mühlbach",
    city: "Frankfurt am Main",
  });
  return { org, restaurant };
}

/** On a phone the sidebar is behind the menu button. */
async function openSidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) >= 768) return;
  // A page that has just switched restaurants renders once more and closes a
  // menu opened too early, so open it until it stays open.
  await expect(async () => {
    const open = page.getByRole("button", { name: "Menü öffnen" });
    if (await open.isVisible()) await open.click();
    await expect(page.getByRole("button", { name: "Menü schließen" })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15000 });
}

function sidebar(page: Page) {
  return page.locator("aside").filter({ has: page.getByTestId("sidebar-role") });
}

async function navLabels(page: Page): Promise<string[]> {
  return (await sidebar(page).getByRole("navigation").getByRole("link").allInnerTexts()).map((t) => t.trim());
}

for (const expected of ROLES) {
  test(`${expected.label}: the sidebar offers what the role may open and nothing else`, async ({
    page,
    context,
  }) => {
    const { org, restaurant } = await world();
    const person = await createUser({
      role: "viewer",
      orgId: org.id,
      firstName: "Maximiliane-Sophie",
      lastName: "von Hohenlohe-Langenburg",
    });
    await addMember(person.user.id, restaurant.id, expected.role);
    await loginAs(context, person.email, person.password);

    // Everybody is sent to the dashboard first; who may not see it is taken on.
    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(new RegExp(`${expected.home}$`));
    await openSidebar(page);
    expect(await navLabels(page)).toEqual(
      // Entries of pages built later are not this test's business.
      expect.arrayContaining(expected.nav),
    );
    const offered = await navLabels(page);
    for (const label of ALL_NAV.filter((n) => !expected.nav.includes(n))) {
      expect(offered, `${expected.label} must not be offered ${label}`).not.toContain(label);
    }
    // The role of this restaurant, not the account role (which is "viewer").
    await expect(page.getByTestId("sidebar-role")).toHaveText(expected.label);
    await snap(page, `sidebar-${expected.role}`);

    await page.goto("/admin/settings");
    const sections = page.getByRole("navigation", { name: "Bereiche der Einstellungen" });
    await expect(sections.locator("a, button")).toHaveText(expected.settings);
    await page.goto("/admin/settings?tab=account");
    await expect(page.getByTestId("account-role")).toHaveText(`Rolle in ${restaurant.name}: ${expected.label}`);
    await expectNoHorizontalOverflow(page);
    await snap(page, `account-${expected.role}`);
  });
}

test("a page the role may not open says so and leads back", async ({ page, context }) => {
  const { org, restaurant } = await world();
  const service = await createUser({ role: "viewer", orgId: org.id });
  await addMember(service.user.id, restaurant.id, "service");
  await loginAs(context, service.email, service.password);

  for (const [path, label] of [
    ["/admin/guests", "Gäste"],
    ["/admin/analytics", "Analytics"],
    ["/admin/billing", "Abrechnung"],
    ["/admin/webhooks", "Webhooks"],
    ["/admin/settings/tables", "Tische & Raumplan"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: `Kein Zugriff auf ${label}` })).toBeVisible();
    await expect(page.getByText(`Ihre Rolle (Service) in ${restaurant.name} umfasst diesen Bereich nicht.`)).toBeVisible();
  }
  await expectNoHorizontalOverflow(page);
  await snap(page, "no-access-service");
  await page.getByRole("link", { name: "Zu meinem Bereich" }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
});

test("the switcher works by keyboard, reloads into the other restaurant and keeps the area", async ({
  page,
  context,
}) => {
  const org = await createOrganisation("Zwei Häuser GmbH");
  const first = await createRestaurant({ orgId: org.id, name: "Erstes Haus", city: "Mainz" });
  const second = await createRestaurant({ orgId: org.id, name: "Zweites Haus mit einem sehr langen Namen am Rheinufer", city: "Wiesbaden" });
  const third = await createRestaurant({ orgId: org.id, name: "Drittes Haus", city: "Worms" });
  const person = await createUser({ role: "viewer", orgId: org.id });
  await addMember(person.user.id, first.id, "restaurant_owner", { createdAt: new Date(Date.now() - 3000) });
  await addMember(person.user.id, second.id, "host", { createdAt: new Date(Date.now() - 2000) });
  await addMember(person.user.id, third.id, "accountant", { createdAt: new Date(Date.now() - 1000) });
  await loginAs(context, person.email, person.password);

  await page.goto("/admin/guests");
  await openSidebar(page);
  const toggle = page.getByRole("button", { name: "Restaurant wechseln" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  const list = page.getByRole("list", { name: "Ihre Restaurants" });
  await expect(list.getByRole("button")).toHaveCount(3);
  // The active restaurant has the focus; arrow keys move, they do not switch.
  await expect(list.getByRole("button", { name: /Erstes Haus/ })).toBeFocused();
  await expect(list.getByRole("button", { name: /Erstes Haus/ })).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("button", { name: /Zweites Haus/ })).toBeFocused();
  await expect(list.getByRole("button", { name: /Zweites Haus/ })).toContainText("Wiesbaden · Empfang");
  await expect(page).toHaveURL(/\/admin\/guests$/);
  await expect(page.getByTestId("sidebar-role")).toHaveText("Inhaber");
  await expectNoHorizontalOverflow(page);
  await snap(page, "switcher-open");

  // Escape closes and gives the focus back.
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();

  // Enter switches. A host has the guest list too, so the area stays.
  await page.keyboard.press("Enter");
  await expect(list.getByRole("button", { name: /Erstes Haus/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("button", { name: /Zweites Haus/ })).toBeFocused();
  await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
  await expect(page).toHaveURL(/\/admin\/guests$/);
  await openSidebar(page);
  await expect(page.getByTestId("sidebar-role")).toHaveText("Empfang");
  await expect(sidebar(page)).toContainText("Zweites Haus mit einem sehr langen Namen am Rheinufer");
  // The choice survives a reload.
  await page.reload();
  await openSidebar(page);
  await expect(page.getByTestId("sidebar-role")).toHaveText("Empfang");

  // The accountant of the third house has no guest list: first page of that role.
  await page.getByRole("button", { name: "Restaurant wechseln" }).click();
  await page.getByRole("list", { name: "Ihre Restaurants" }).getByRole("button", { name: /Drittes Haus/ }).click();
  await page.waitForURL(/\/admin\/analytics$/);
  await openSidebar(page);
  await expect(page.getByTestId("sidebar-role")).toHaveText("Buchhaltung");
});

test("with many restaurants the switcher can be searched", async ({ page, context }) => {
  const org = await createOrganisation("Große Gruppe GmbH");
  const owner = await createUser({ role: "org_owner", orgId: org.id });
  const names = ["Adler", "Bären", "Krone", "Linde", "Löwen", "Ochsen", "Rössle", "Sonne", "Zum Goldenen Hirschen in der Altstadt"];
  for (const name of names) await createRestaurant({ orgId: org.id, name, city: "Stuttgart" });
  await loginAs(context, owner.email, owner.password);
  await page.goto("/platform/overview");
  const all = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
  await page.request.post("/api/platform/impersonate", { data: { restaurantId: all[0].id } });

  await page.goto("/admin/dashboard");
  await openSidebar(page);
  await page.getByRole("button", { name: "Restaurant wechseln" }).click();
  const search = page.getByRole("searchbox", { name: "Restaurant suchen" });
  await expect(search).toBeFocused();
  const list = page.getByRole("list", { name: "Ihre Restaurants" });
  await expect(list.getByRole("button")).toHaveCount(9);
  await search.fill("hirsch");
  await expect(list.getByRole("button")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("button", { name: /Zum Goldenen Hirschen/ })).toBeFocused();
  await expectNoHorizontalOverflow(page);
  await snap(page, "switcher-many");
  await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await openSidebar(page);
  await expect(sidebar(page)).toContainText("Zum Goldenen Hirschen in der Altstadt");
});

test("an organisation owner: no restaurant chosen, then inside one with owner rights, and back", async ({
  page,
  context,
}) => {
  const { org, restaurant } = await world();
  const owner = await createUser({ role: "org_owner", orgId: org.id, firstName: "Gerhard", lastName: "Wirth" });
  await loginAs(context, owner.email, owner.password);

  // Nothing chosen and no membership.
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Kein Restaurant ausgewählt" })).toBeVisible();
  await expect(page.getByText("Öffnen Sie ein Restaurant aus der Übersicht.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "orgowner-none");

  // The page offers the organisation's restaurants.
  await page.getByRole("button", { name: new RegExp(restaurant.name) }).click();
  await page.waitForURL(/\/admin\/dashboard$/);
  // The address is the same as before the choice: wait until the page of the
  // restaurant has replaced the empty one before opening the menu.
  await expect(page.getByRole("heading", { name: "Kein Restaurant ausgewählt" })).toBeHidden();
  await page.waitForLoadState("networkidle");
  await openSidebar(page);
  await expect(page.getByTestId("sidebar-role")).toContainText("Organisationsinhaber");
  await expect(page.getByTestId("sidebar-role")).toContainText("Inhaberrechte über Ihre Organisation");
  await expect.poll(() => navLabels(page)).toEqual(expect.arrayContaining([...ALL_NAV]));
  await snap(page, "orgowner-inside");

  await page.goto("/admin/settings?tab=account");
  await expect(page.getByTestId("account-role")).toContainText(`Rolle in ${restaurant.name}: Organisationsinhaber`);
  await expect(page.getByTestId("account-role")).toContainText("Inhaberrechte über Ihre Organisation");

  // And a way back to the organisation.
  await openSidebar(page);
  await sidebar(page).getByRole("link", { name: "Zur Organisation" }).click();
  await expect(page).toHaveURL(/\/platform\/overview$/);
});

for (const kind of ["admin", "support"] as const) {
  test(`a platform ${kind} enters a restaurant for a limited time`, async ({ page, context }) => {
    const { org, restaurant } = await world();
    const owner = await createUser({ role: "viewer", orgId: org.id, firstName: "Ottilie", lastName: "Inhaberin" });
    await addMember(owner.user.id, restaurant.id, "restaurant_owner");
    const account = await createUser({ role: kind === "admin" ? "platform_admin" : "platform_support" });
    await loginAs(context, account.email, account.password);

    await page.goto(`/platform/restaurants/${restaurant.id}`);
    await page.getByRole("button", { name: /Restaurant-Admin öffnen/ }).click();
    await page.waitForURL(/\/admin\/dashboard$/);

    const bar = page.getByText(kind === "admin" ? /Sie arbeiten in/ : /Sie sehen/).locator("..");
    await expect(bar).toContainText(restaurant.name);
    await expect(bar).toContainText(kind === "admin" ? "als Plattform-Admin" : "als Plattform-Support, nur lesend");
    await expect(bar).toContainText(/bis \d{2}:\d{2} Uhr \(noch 3 Std\. 5\d Min\.\)/);
    await expect(page.getByRole("button", { name: "Zurück zur Plattform" })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await openSidebar(page);
    await expect(page.getByTestId("sidebar-role")).toContainText(kind === "admin" ? "Plattform-Admin" : "Plattform-Support");
    await expect(page.getByTestId("sidebar-role")).toContainText(
      kind === "admin" ? /Zugang über die Plattform, noch 3 Std\./ : /Nur lesend, noch 3 Std\./,
    );
    await snap(page, `entry-${kind}`);

    if (kind === "support") {
      // Read-only: no page for changing the booking page.
      await page.goto("/admin/booking-page");
      await expect(page.getByRole("heading", { name: "Kein Zugriff auf Buchungsseite" })).toBeVisible();
      await expect(page.getByText(/Der Zugang als Plattform-Support umfasst diesen Bereich/)).toBeVisible();
      await page.goto("/admin/settings/team");
      await expect(page.getByRole("list", { name: "Teammitglieder" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Person einladen" })).toHaveCount(0);
    } else {
      await page.goto("/admin/settings/team");
      await expect(page.getByRole("button", { name: "Person einladen" })).toBeVisible();
    }

    await page.getByRole("button", { name: "Zurück zur Plattform" }).click();
    await expect(page).toHaveURL(/\/platform\/restaurants$/);
    // The entry is over: the admin has no restaurant for this account.
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Kein Restaurant ausgewählt" })).toBeVisible();
  });
}

test("no restaurant, a lost restaurant and a locked restaurant each get their own page", async ({
  page,
  context,
  browser,
}) => {
  const { org, restaurant } = await world();
  const other = await createRestaurant({ orgId: org.id, name: "Zweites Haus", city: "Mainz" });

  // Nobody's member.
  const nobody = await createUser({ role: "host" });
  await loginAs(context, nobody.email, nobody.password);
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Kein Restaurant ausgewählt" })).toBeVisible();
  await expect(page.getByText("Bitten Sie die Inhaberin oder den Inhaber Ihres Restaurants")).toBeVisible();
  await expect(page.getByRole("button", { name: "Abmelden" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "state-none");

  // Lost: the chosen restaurant is taken away while the other stays.
  const second = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  const member = await createUser({ role: "viewer", orgId: org.id });
  await addMember(member.user.id, restaurant.id, "host", { createdAt: new Date(Date.now() - 2000) });
  await addMember(member.user.id, other.id, "service");
  await loginAs(second, member.email, member.password);
  const theirs = await second.newPage();
  await theirs.goto("/admin/dashboard");
  await theirs.request.post("/api/admin/me/restaurant", { data: { restaurantId: restaurant.id } });
  await db.delete(schema.userRestaurants).where(eq(schema.userRestaurants.restaurantId, restaurant.id));
  await theirs.goto("/admin/dashboard");
  await expect(theirs.getByRole("heading", { name: "Dieses Restaurant ist für Sie nicht mehr verfügbar" })).toBeVisible();
  await expectNoHorizontalOverflow(theirs);
  await snap(theirs, "state-lost");
  // The page offers what is left, and never switches silently.
  await theirs.getByRole("button", { name: /Zweites Haus/ }).click();
  await theirs.waitForURL(/\/admin\/dashboard$/);
  await expect(theirs.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  // Locked by the platform.
  await db.update(schema.restaurants).set({ status: "suspended" }).where(eq(schema.restaurants.id, other.id));
  await theirs.reload();
  await expect(theirs.getByRole("heading", { name: "Zweites Haus ist gesperrt" })).toBeVisible();
  await expect(theirs.getByRole("link", { name: "support@platzeo.de" })).toBeVisible();
  // Service staff cannot take the data out; the owner can (S3R4-01).
  await expect(theirs.getByRole("link", { name: "Daten exportieren" })).toHaveCount(0);
  await expectNoHorizontalOverflow(theirs);
  await snap(theirs, "state-locked");
  await second.close();

  const ownerContext = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  const owner = await createUser({ role: "viewer", orgId: org.id });
  await addMember(owner.user.id, other.id, "restaurant_owner");
  await loginAs(ownerContext, owner.email, owner.password);
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto("/admin/dashboard");
  await expect(ownerPage.getByRole("heading", { name: "Zweites Haus ist gesperrt" })).toBeVisible();
  const exportLink = ownerPage.getByRole("link", { name: "Daten exportieren" });
  await expect(exportLink).toHaveAttribute("href", "/api/admin/export");
  // On a touch screen every action of the page is a full finger high (AO-33, S3CJ-03).
  if (test.info().project.name !== "desktop") {
    for (const action of [
      exportLink,
      ownerPage.getByRole("link", { name: "support@platzeo.de" }),
      ownerPage.getByRole("button", { name: "Abmelden" }),
    ]) {
      const box = await action.boundingBox();
      expect(box!.height, `${await action.textContent()} on touch`).toBeGreaterThanOrEqual(43.5);
    }
  }
  const download = await ownerPage.request.get("/api/admin/export");
  expect(download.status()).toBe(200);
  await ownerContext.close();
});

test("changing the login e-mail asks for the password, changing the name does not", async ({ page, context }) => {
  const { org, restaurant } = await world();
  const person = await createUser({ role: "viewer", orgId: org.id, firstName: "Lotte", lastName: "Grünewald" });
  await addMember(person.user.id, restaurant.id, "host");
  await loginAs(context, person.email, person.password);
  await page.goto("/admin/settings?tab=account");

  const profile = page.locator("section").filter({ has: page.getByRole("heading", { name: "Mein Profil" }) });
  await expect(profile.getByLabel("E-Mail (Login)")).toHaveValue(person.email);
  await expect(profile.getByLabel("Aktuelles Passwort")).toHaveCount(0);

  // A new name alone is saved without the password.
  await profile.getByLabel("Nachname").fill("Grünewald-Hohenstein");
  await expect(profile.getByLabel("Aktuelles Passwort")).toHaveCount(0);
  await profile.getByRole("button", { name: "Speichern" }).click();
  await expect(profile.getByText("Gespeichert")).toBeVisible();
  // The saved name stays in the form and reaches the sidebar without a reload.
  await expect(page.locator("aside").getByText("Lotte Grünewald-Hohenstein")).toBeAttached();
  await expect(profile.getByLabel("Nachname")).toHaveValue("Grünewald-Hohenstein");

  // A new address brings the field up.
  const next = uniqueEmail("neue-adresse");
  await profile.getByLabel("E-Mail (Login)").fill(next);
  await expect(profile.getByLabel("Aktuelles Passwort")).toBeVisible();
  await expect(profile.getByText("Bitte bestätigen Sie die Änderung mit Ihrem Passwort.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "account-email-password");

  // Without or with a wrong password nothing changes.
  await profile.getByRole("button", { name: "Speichern" }).click();
  await expect(profile.getByText("Bitte geben Sie Ihr aktuelles Passwort ein, um die E-Mail-Adresse zu ändern.")).toBeVisible();
  await profile.getByLabel("Aktuelles Passwort").fill("Falsches-Passwort-1");
  await profile.getByRole("button", { name: "Speichern" }).click();
  await expect(profile.getByText("Aktuelles Passwort ist falsch")).toBeVisible();
  const [before] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
  expect(before.email).toBe(person.email);

  // With the right one the change is asked for, not made: the login stays
  // the old address until the link sent to the new one is confirmed.
  await profile.getByLabel("Aktuelles Passwort").fill(DEFAULT_PASSWORD);
  await profile.getByRole("button", { name: "Speichern" }).click();
  const waiting = profile.getByTestId("pending-email");
  await expect(waiting).toContainText("Neue Adresse wartet auf Bestätigung");
  await expect(waiting).toContainText(next);
  await expect(profile.getByLabel("Aktuelles Passwort")).toHaveCount(0);
  await expect(profile.getByLabel("E-Mail (Login)")).toHaveValue(person.email);
  const [after] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
  expect(after.email).toBe(person.email);
  await expectNoHorizontalOverflow(page);
  await snap(page, "account-email-waiting");
  // The notice survives a reload: it comes from the server.
  await page.reload();
  await expect(profile.getByTestId("pending-email")).toContainText(next);
  await expect(profile.getByLabel("E-Mail (Login)")).toHaveValue(person.email);

  // Typing another address brings the password field up, the old one hides it.
  await profile.getByLabel("E-Mail (Login)").fill("noch-eine@platzeo-test.example");
  await expect(profile.getByLabel("Aktuelles Passwort")).toBeVisible();
  await profile.getByLabel("E-Mail (Login)").fill(person.email);
  await expect(profile.getByLabel("Aktuelles Passwort")).toHaveCount(0);

  // The person can drop the change.
  await profile.getByRole("button", { name: "Änderung abbrechen" }).click();
  await expect(profile.getByTestId("pending-email")).toHaveCount(0);
});

test("a new login e-mail takes effect through the link sent to it", async ({ page, context, browser }) => {
  const { org, restaurant } = await world();
  const person = await createUser({ role: "viewer", orgId: org.id, firstName: "Karl", lastName: "Wechsel" });
  await addMember(person.user.id, restaurant.id, "host");
  await loginAs(context, person.email, person.password);
  await page.goto("/admin/settings?tab=account");

  const profile = page.locator("section").filter({ has: page.getByRole("heading", { name: "Mein Profil" }) });
  const next = uniqueEmail("bestaetigt");
  await expect(profile.getByLabel("E-Mail (Login)")).toHaveValue(person.email);
  await profile.getByLabel("E-Mail (Login)").fill(next);
  await profile.getByLabel("Aktuelles Passwort").fill(DEFAULT_PASSWORD);
  await profile.getByRole("button", { name: "Speichern" }).click();
  await expect(profile.getByTestId("pending-email")).toContainText(next);

  // The old address is told, with a way to object.
  const notice = await waitForMail({ to: person.email, subject: "soll geändert werden" });
  expect(mailLink(notice, "/invite/email")).toContain("token=");

  // The new address confirms on a page of its own, signed in or not.
  const mail = await waitForMail({ to: next, subject: "neue Anmelde-Adresse" });
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  const theirs = await other.newPage();
  await theirs.goto(toTestUrl(mailLink(mail, "/invite/email")));
  await expect(theirs.getByRole("heading", { name: "Neue Anmelde-Adresse bestätigen" })).toBeVisible();
  await expect(theirs.getByText(next)).toBeVisible();
  await expectNoHorizontalOverflow(theirs);
  await snap(theirs, "account-email-confirm-page");
  // Opening the page changed nothing.
  const [before] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
  expect(before.email).toBe(person.email);
  await theirs.getByRole("button", { name: "Adresse bestätigen" }).click();
  await expect(theirs.getByRole("heading", { name: "Ihre neue Anmelde-Adresse gilt" })).toBeVisible();
  const [after] = await db.select().from(schema.users).where(eq(schema.users.id, person.user.id));
  expect(after.email).toBe(next);
  await other.close();

  // The form shows the new address and nothing waits any more.
  await page.reload();
  await expect(profile.getByLabel("E-Mail (Login)")).toHaveValue(next);
  await expect(profile.getByTestId("pending-email")).toHaveCount(0);
});

test("the password form refuses the current password as the new one", async ({ page, context }) => {
  const { org, restaurant } = await world();
  const person = await createUser({ role: "viewer", orgId: org.id });
  await addMember(person.user.id, restaurant.id, "host");
  await loginAs(context, person.email, person.password);
  await page.goto("/admin/settings?tab=account");
  const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "Passwort ändern" }) });
  await form.getByLabel("Aktuelles Passwort").fill(DEFAULT_PASSWORD);
  await form.getByLabel("Neues Passwort", { exact: true }).fill(DEFAULT_PASSWORD);
  await form.getByLabel("Neues Passwort bestätigen").fill(DEFAULT_PASSWORD);
  await form.getByRole("button", { name: "Passwort ändern" }).click();
  await expect(form.getByText("Das neue Passwort muss sich vom aktuellen unterscheiden.")).toBeVisible();
});
