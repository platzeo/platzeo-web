/**
 * Team, custom roles, device permissions and API keys in the restaurant
 * admin, at desktop, tablet and phone width. Every test builds its own
 * restaurant, so they run side by side.
 */
import { eq } from "drizzle-orm";
import { apiKeyRequest, staffRequest } from "../helpers/auth";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import {
  createOwnedRestaurant,
  createRestaurant,
  createUser,
  type OwnedRestaurant,
} from "../helpers/fixtures";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { addMember, createOrganisation, pairDevice } from "../helpers/roles";
import { expect, expectNoHorizontalOverflow, loginAs, loginThroughForm, test, type Page } from "./fixtures";
import { snap } from "./access-snap";

const NEW_PASSWORD = "Neues-Passwort-2026";

/**
 * A restaurant with its owner, inside an organisation: one without is asked
 * for its billing state on every admin page and answers 409 (see the
 * findings), which would show up as a console error in every test here.
 */
async function ownedHome(): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Testbetrieb GmbH");
  return createOwnedRestaurant({ orgId: org.id });
}

/** A member of `home` with a role of its own. */
async function member(home: OwnedRestaurant, role: "manager" | "host" | "service" | "viewer", firstName: string) {
  return createUser({ role, restaurantId: home.restaurant.id, firstName, lastName: "Beispiel" });
}

function row(page: Page, name: string) {
  return page.getByRole("list", { name: "Teammitglieder" }).getByRole("listitem").filter({ hasText: name });
}

/** A row of the list of invitations that were not accepted (yet). */
function invitationRow(page: Page, name: string) {
  return page.getByRole("list", { name: "Einladungen" }).getByRole("listitem").filter({ hasText: name });
}

async function openTeam(page: Page) {
  await page.goto("/admin/settings/team");
  await expect(page.getByRole("list", { name: "Teammitglieder" })).toBeVisible();
}

// ── Team ─────────────────────────────────────────────────────────────

test("the owner invites a person, who accepts with a password and sees what the role allows", async ({
  page,
  context,
  browser,
  issues,
}) => {
  test.slow();
  const home = await ownedHome();
  const email = uniqueEmail("eingeladen");
  await loginAs(context, home.owner.email, home.owner.password);
  await openTeam(page);

  await page.getByRole("button", { name: "Person einladen" }).click();
  const form = page.getByRole("group", { name: "Person einladen" });
  await form.getByLabel("Vorname").fill("Annegret");
  await form.getByLabel("Nachname").fill("Schmidt-Hohenlohe");
  await form.getByLabel("E-Mail-Adresse").fill(email);
  await form.getByRole("radio", { name: "Service", exact: true }).check();
  await snap(page, "team-invite-form", { full: true });
  await form.getByRole("button", { name: "Einladung senden" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Die Einladung wurde an" })).toContainText(email);
  // Invited is not a member: the person is listed under "Einladungen" until
  // they have accepted.
  await expect(row(page, "Annegret Schmidt-Hohenlohe")).toHaveCount(0);
  const invited = invitationRow(page, "Annegret Schmidt-Hohenlohe");
  await expect(invited).toContainText("Service");
  await expect(invited).toContainText("Einladung offen, gültig bis");
  await expectNoHorizontalOverflow(page);
  await snap(page, "team-invited", { full: true });

  // The mail carries the link to the page where the person accepts.
  const mail = await waitForMail({ to: email, subject: "Einladung ins Team" });
  const guest = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  const theirs = await guest.newPage();
  await theirs.goto(toTestUrl(mailLink(mail, "/invite/team")));
  await expect(theirs.getByRole("heading", { name: /Einladung ins Team von/ })).toBeVisible();
  await expectNoHorizontalOverflow(theirs);
  await snap(theirs, "team-invitation-page", { full: true });
  await theirs.getByLabel("Passwort", { exact: true }).fill(NEW_PASSWORD);
  await theirs.getByLabel("Passwort wiederholen").fill(NEW_PASSWORD);
  await theirs.getByRole("button", { name: "Einladung annehmen" }).click();
  await expect(theirs.getByRole("heading", { name: /Willkommen im Team von/ })).toBeVisible();
  await theirs.getByRole("link", { name: "Zur Anmeldung" }).click();
  await loginThroughForm(theirs, email, NEW_PASSWORD);
  await theirs.waitForURL("**/admin/dashboard");

  // Service: the day plan and the tables, nothing else.
  if (test.info().project.name === "desktop") {
    const nav = theirs.getByRole("navigation").first();
    await expect(nav.getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Tische" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Gäste" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Staff App" })).toHaveCount(0);
    await expect(theirs.getByTestId("sidebar-role")).toHaveText("Service");
  }
  await theirs.goto("/admin/settings/team");
  await expect(theirs.getByRole("heading", { name: "Kein Zugriff auf Team" })).toBeVisible();
  await guest.close();

  // Accepted: a member now, and no invitation any more.
  await page.reload();
  await expect(row(page, "Annegret Schmidt-Hohenlohe")).toContainText("Service");
  await expect(page.getByRole("list", { name: "Einladungen" })).toHaveCount(0);
  expect(issues.all()).toEqual([]);
});

test("a role change shows in the list and applies on the member's next page load", async ({
  page,
  context,
  browser,
}) => {
  const home = await ownedHome();
  const lotte = await member(home, "host", "Lotte");
  await loginAs(context, home.owner.email, home.owner.password);

  const theirs = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  await loginAs(theirs, lotte.email, lotte.password);
  const theirPage = await theirs.newPage();
  await theirPage.goto("/admin/guests");
  await expect(theirPage.getByRole("heading", { name: /Kein Zugriff/ })).toHaveCount(0);

  await openTeam(page);
  await row(page, "Lotte Beispiel").getByRole("button", { name: "Rolle von Lotte Beispiel ändern" }).click();
  const panel = page.getByRole("group", { name: "Rolle von Lotte Beispiel ändern" });
  await expect(panel.getByRole("radio", { name: "Empfang", exact: true })).toBeChecked();
  await expect(panel.getByRole("button", { name: "Rolle speichern" })).toBeDisabled();
  await panel.getByRole("radio", { name: "Nur ansehen", exact: true }).check();
  await panel.getByRole("button", { name: "Rolle speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "hat jetzt die Rolle Nur ansehen" })).toBeVisible();
  await expect(row(page, "Lotte Beispiel")).toContainText("Nur ansehen");

  await theirPage.reload();
  await expect(theirPage.getByRole("heading", { name: "Kein Zugriff auf Gäste" })).toBeVisible();
  await theirs.close();
});

test("removing a person says what happens to their devices and ends their access", async ({
  page,
  context,
  browser,
}) => {
  const home = await ownedHome();
  const samir = await member(home, "service", "Samir");
  const device = await pairDevice(samir.user.id, home.restaurant.id);
  expect((await staffRequest(device.token, "/api/admin/me")).status).toBe(200);

  const theirs = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  await loginAs(theirs, samir.email, samir.password);
  const theirPage = await theirs.newPage();
  await theirPage.goto("/admin/dashboard");
  await expect(theirPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  await loginAs(context, home.owner.email, home.owner.password);
  await openTeam(page);
  await expect(row(page, "Samir Beispiel")).toContainText("1 Gerät");
  await row(page, "Samir Beispiel").getByRole("button", { name: "Samir Beispiel aus dem Team entfernen" }).click();
  const panel = page.getByRole("group", { name: "Samir Beispiel aus dem Team entfernen?" });
  await expect(panel).toContainText("wird sofort abgemeldet");
  await expect(panel).toContainText("Das Platzeo-Konto selbst bleibt bestehen");
  await expectNoHorizontalOverflow(page);
  await snap(page, "team-remove-question", { full: true });
  await panel.getByRole("button", { name: "Aus dem Team entfernen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "gehört nicht mehr zum Team" })).toBeVisible();
  await expect(row(page, "Samir Beispiel")).toHaveCount(0);

  // The device is signed out and the browser session has no restaurant left.
  expect((await staffRequest(device.token, "/api/admin/me")).status).toBe(401);
  await theirPage.reload();
  await expect(theirPage.getByRole("heading", { name: "Kein Restaurant ausgewählt" })).toBeVisible();
  await theirs.close();
});

test("the team page shows the guard rails before the server refuses", async ({ page, context }) => {
  const home = await ownedHome();
  const manager = await member(home, "manager", "Mehmet");
  await member(home, "host", "Lotte");
  await loginAs(context, manager.email, manager.password);
  await openTeam(page);

  // Somebody above the manager: explained, no buttons.
  const owner = row(page, home.owner.user.lastName);
  await expect(owner).toContainText("mehr Rechte als Sie");
  await expect(owner.getByRole("button")).toHaveCount(0);

  // The manager's own row.
  const self = row(page, "Mehmet Beispiel");
  await expect(self).toContainText("(Sie)");
  await expect(self).toContainText("Ihre eigene Rolle ändert eine andere Person");
  await expect(self.getByRole("button")).toHaveCount(0);

  // A role with more than the manager holds cannot be handed out.
  await row(page, "Lotte Beispiel").getByRole("button", { name: "Rolle von Lotte Beispiel ändern" }).click();
  const panel = page.getByRole("group", { name: "Rolle von Lotte Beispiel ändern" });
  await expect(panel.getByRole("radio", { name: "Inhaber", exact: true })).toBeDisabled();
  await expect(panel).toContainText("enthält Rechte, die Sie selbst nicht haben");
  await expect(panel.getByRole("radio", { name: "Service", exact: true })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
  await snap(page, "team-guard-rails-manager", { full: true });
});

test("the only owner cannot be removed or demoted, and the page says why", async ({ page, context }) => {
  const org = await createOrganisation("Gruppe Letzter Inhaber");
  const restaurant = await createRestaurant({ orgId: org.id });
  const owner = await createUser({ role: "viewer", orgId: org.id, firstName: "Ottilie", lastName: "Einzig" });
  await addMember(owner.user.id, restaurant.id, "restaurant_owner");
  const orgOwner = await createUser({ role: "org_owner", orgId: org.id });

  await loginAs(context, orgOwner.email, orgOwner.password);
  await page.goto("/platform/restaurants");
  await page.request.post("/api/platform/impersonate", { data: { restaurantId: restaurant.id } });
  await openTeam(page);

  const only = row(page, "Ottilie Einzig");
  await expect(only).toContainText("Einzige Person mit der Rolle Inhaber");
  await expect(only.getByRole("button")).toHaveCount(0);
  // The server agrees.
  const res = await page.request.delete(`/api/admin/team/${owner.user.id}`);
  expect(res.status()).toBe(409);
  expect((await res.json()).code).toBe("LAST_OWNER");
});

test("an existing account is invited like anybody else, accepts after signing in, and a second invitation is refused in German", async ({
  page,
  context,
  browser,
}) => {
  test.slow();
  const home = await ownedHome();
  const other = await createUser({ role: "host", firstName: "Bestehend", lastName: "Konto" });
  await loginAs(context, home.owner.email, home.owner.password);
  await openTeam(page);

  for (const attempt of [1, 2]) {
    await page.getByRole("button", { name: "Person einladen" }).click();
    const form = page.getByRole("group", { name: "Person einladen" });
    await form.getByLabel("Vorname").fill("Bestehend");
    await form.getByLabel("Nachname").fill("Konto");
    await form.getByLabel("E-Mail-Adresse").fill(other.email);
    await form.getByRole("button", { name: "Einladung senden" }).click();
    if (attempt === 1) {
      // The page says nothing about the address having an account, and the
      // account is not a member yet.
      const status = page.getByRole("status").filter({ hasText: "Die Einladung wurde an" });
      await expect(status).toContainText("sobald sie die Einladung über den Link in der E-Mail angenommen hat");
      await expect(page.getByText(/hat bereits ein Platzeo-Konto/i)).toHaveCount(0);
      await expect(row(page, "Bestehend Konto")).toHaveCount(0);
      await expect(invitationRow(page, "Bestehend Konto")).toContainText("Empfang");
    } else {
      await expect(form.getByRole("alert")).toHaveText(/gibt es bereits eine Einladung/);
      await form.getByRole("button", { name: "Abbrechen" }).click();
    }
  }

  // The person opens the link: no password form, they sign in and accept.
  const mail = await waitForMail({ to: other.email, subject: "Einladung ins Team" });
  const guest = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  const theirs = await guest.newPage();
  await theirs.goto(toTestUrl(mailLink(mail, "/invite/team")));
  await expect(theirs.getByText(/gibt es bereits ein platzeo-Konto/)).toBeVisible();
  await expect(theirs.getByLabel("Passwort", { exact: true })).toHaveCount(0);
  await snap(theirs, "team-invitation-known-account", { full: true });
  await theirs.getByRole("link", { name: "Anmelden und fortfahren" }).click();
  // On the login page the link led to (it carries the way back), not through
  // the helper, which would open /login afresh and lose it.
  await theirs.waitForURL(/\/login\?callbackUrl=/);
  await theirs.getByLabel("E-Mail").fill(other.email);
  await theirs.getByLabel("Passwort").fill(other.password);
  await theirs.getByRole("button", { name: /anmelden/i }).click();
  await theirs.waitForURL(/\/invite\/team/);
  await theirs.getByRole("button", { name: "Einladung annehmen" }).click();
  await expect(theirs.getByRole("heading", { name: /Sie gehören jetzt zum Team von/ })).toBeVisible();
  await theirs.getByRole("button", { name: /öffnen$/ }).click();
  await theirs.waitForURL("**/admin/dashboard");
  await guest.close();

  await page.reload();
  await expect(row(page, "Bestehend Konto")).toContainText("Empfang");
});

test("an invitation can be withdrawn; an expired one says so and can be sent again", async ({ page, context }) => {
  const home = await ownedHome();
  await loginAs(context, home.owner.email, home.owner.password);
  const email = uniqueEmail("zurueck");
  const late = uniqueEmail("zu-spaet");
  for (const [address, lastName] of [[email, "Zurück"], [late, "Zuspät"]] as const) {
    const res = await page.request.post("/api/admin/team", {
      data: { firstName: "Wanda", lastName, email: address, role: "host" },
    });
    expect(res.status()).toBe(201);
  }
  await db
    .update(schema.teamInvitations)
    .set({ expiresAt: new Date(Date.now() - 3600_000) })
    .where(eq(schema.teamInvitations.email, late));
  await openTeam(page);

  const expired = invitationRow(page, "Wanda Zuspät");
  await expect(expired).toContainText("Einladung abgelaufen am");
  await snap(page, "team-invitations-open-and-expired", { full: true });
  await expired.getByRole("button", { name: /erneut senden/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "erneut an" })).toContainText(late);
  await expect(invitationRow(page, "Wanda Zuspät")).toContainText("Einladung offen, gültig bis");

  const open = invitationRow(page, "Wanda Zurück");
  await open.getByRole("button", { name: /zurückziehen/ }).click();
  await expect(open.getByRole("group", { name: /zurückziehen\?/ })).toContainText("Der Link aus der E-Mail funktioniert danach nicht mehr");
  await open.getByRole("button", { name: "Einladung zurückziehen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde zurückgezogen" })).toContainText(email);
  await expect(invitationRow(page, "Wanda Zurück")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("the invitation form checks its fields before sending", async ({ page, context }) => {
  const home = await ownedHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await openTeam(page);
  await page.getByRole("button", { name: "Person einladen" }).click();
  const form = page.getByRole("group", { name: "Person einladen" });
  // Opening the panel puts the focus into it.
  await expect(form.getByLabel("Vorname")).toBeFocused();
  await form.getByLabel("E-Mail-Adresse").fill("keine-adresse");
  await form.getByRole("button", { name: "Einladung senden" }).click();
  await expect(form).toContainText("Bitte geben Sie den Vornamen an.");
  await expect(form).toContainText("Diese E-Mail-Adresse ist nicht vollständig.");
  await form.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("button", { name: "Person einladen" })).toBeFocused();
});

// ── Roles ────────────────────────────────────────────────────────────

test("the roles page describes the built-in roles in plain words", async ({ page, context, issues }) => {
  const home = await ownedHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/roles");
  await expect(page.getByRole("heading", { name: "Eingebaute Rollen" })).toBeVisible();
  for (const role of ["Inhaber", "Manager", "Empfang", "Buchhaltung", "Service", "Nur ansehen"]) {
    await expect(page.getByText(`Was darf die Rolle ${role}?`)).toBeVisible();
  }
  await page.getByText("Was darf die Rolle Service?").click();
  const service = page.getByRole("listitem").filter({ hasText: "Was darf die Rolle Service?" });
  await expect(service).toContainText("Tagesplan ansehen, Status ändern");
  await expect(service).toContainText("Kein Zugriff auf");
  await expect(service).toContainText("Abrechnung");
  // No permission keys on screen.
  await expect(page.getByText("reservations.read")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, "roles-built-in", { full: true });
  expect(issues.all()).toEqual([]);
});

test("the owner builds a custom role from a built-in one, assigns it, and the member gets exactly that", async ({
  page,
  context,
  browser,
}) => {
  test.slow();
  const home = await ownedHome();
  const derya = await member(home, "viewer", "Derya");
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/roles");
  await page.getByRole("button", { name: "Service als Vorlage für eine eigene Rolle verwenden" }).click();

  await expect(page.getByRole("heading", { name: "Eigene Rolle anlegen" })).toBeVisible();
  await expect(page.getByLabel("Ausgangspunkt")).toHaveValue("service");
  await expect(page.getByText("7 Berechtigungen ausgewählt")).toBeVisible();
  await expect(page.getByLabel("Tagesplan ansehen (Reservierungen von heute)")).toBeChecked();

  // Editing guests needs seeing them: selected along, and said so.
  await expect(page.getByLabel("Gästeliste und Gästeprofile ansehen")).not.toBeChecked();
  await page.getByLabel("Gästedaten und Notizen bearbeiten").check();
  await expect(page.getByLabel("Gästeliste und Gästeprofile ansehen")).toBeChecked();
  await expect(page.getByRole("status").filter({ hasText: "Mit ausgewählt" })).toContainText(
    "Gästeliste und Gästeprofile ansehen",
  );
  // Taking away what others build on takes those along.
  await page.getByLabel("Treuekarten scannen").uncheck();
  await expect(page.getByLabel("Stempel oder Punkte gutschreiben")).not.toBeChecked();
  await expect(page.getByRole("status").filter({ hasText: "Mit entfernt" })).toContainText(
    "Stempel oder Punkte gutschreiben",
  );
  await expect(page.getByText("7 Berechtigungen ausgewählt")).toBeVisible();

  // A name is required.
  await page.getByRole("button", { name: "Rolle anlegen" }).click();
  await expect(page.getByText("Bitte geben Sie der Rolle einen Namen.")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Schichtleitung Abendservice");
  await expect(page.getByText("Bitte geben Sie der Rolle einen Namen.")).toHaveCount(0);
  await page.getByLabel("Beschreibung (optional)").fill("Service mit Zugriff auf die Gästekartei");
  await expectNoHorizontalOverflow(page);
  await snap(page, "roles-editor", { full: true });
  await snap(page, "roles-editor-window");
  await page.getByRole("button", { name: "Rolle anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde angelegt" })).toBeVisible();
  await expect(page.getByText("Niemandem zugewiesen")).toBeVisible();

  // Assign it under Team.
  await openTeam(page);
  await row(page, "Derya Beispiel").getByRole("button", { name: "Rolle von Derya Beispiel ändern" }).click();
  const panel = page.getByRole("group", { name: "Rolle von Derya Beispiel ändern" });
  await panel.getByRole("radio", { name: "Schichtleitung Abendservice", exact: true }).check();
  await panel.getByRole("button", { name: "Rolle speichern" }).click();
  await expect(row(page, "Derya Beispiel")).toContainText("Schichtleitung Abendservice");
  await expect(row(page, "Derya Beispiel")).toContainText("Eigene Rolle");

  // The member: guests yes, loyalty no.
  const theirs = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "de-DE" });
  await loginAs(theirs, derya.email, derya.password);
  const theirPage = await theirs.newPage();
  const me = await (await theirPage.request.get("/api/admin/me")).json();
  expect(me.roleLabel).toBe("Schichtleitung Abendservice");
  expect([...me.permissions].sort()).toEqual(
    [
      "guests.read",
      "guests.update",
      "reservations.read",
      "reservations.status",
      "settings.read",
      "tables.read",
      "tables.set_status",
    ].sort(),
  );
  await theirPage.goto("/admin/guests");
  await expect(theirPage.getByRole("heading", { name: /Kein Zugriff/ })).toHaveCount(0);
  await theirPage.goto("/admin/loyalty");
  await expect(theirPage.getByRole("heading", { name: "Kein Zugriff auf Treueprogramm" })).toBeVisible();
  await theirPage.goto("/admin/settings?tab=account");
  await expect(theirPage.getByTestId("account-role")).toContainText("Schichtleitung Abendservice");
  await theirs.close();
});

test("a custom role can be renamed, is protected while somebody has it, and can be deleted afterwards", async ({
  page,
  context,
}) => {
  const home = await ownedHome();
  const kai = await member(home, "viewer", "Kai");
  const [role] = await db
    .insert(schema.customRoles)
    .values({
      restaurantId: home.restaurant.id,
      name: "Küche",
      description: "Sieht den Tagesplan",
      permissions: ["reservations.read", "tables.read", "settings.read"],
    })
    .returning();
  await db
    .update(schema.userRestaurants)
    .set({ customRoleId: role.id })
    .where(eq(schema.userRestaurants.userId, kai.user.id));

  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/roles");
  const custom = page.getByRole("region", { name: "Eigene Rollen" });
  const item = custom.getByRole("listitem");
  await expect(item).toContainText("1 Person: Kai Beispiel");

  // In use: the page names who has it instead of deleting.
  await item.getByRole("button", { name: "Rolle Küche löschen" }).click();
  const blocked = page.getByRole("group", { name: "„Küche“ ist noch vergeben" });
  await expect(blocked).toContainText("Eine Person hat diese Rolle: Kai Beispiel");
  await expect(blocked.getByRole("button", { name: "Rolle löschen" })).toHaveCount(0);
  await snap(page, "roles-in-use", { full: true });
  const refused = await page.request.delete(`/api/admin/roles/${role.id}`);
  expect(refused.status()).toBe(409);
  await blocked.getByRole("button", { name: "Schließen" }).click();

  // Rename.
  await item.getByRole("button", { name: "Rolle Küche bearbeiten" }).click();
  await expect(page.getByText("1 Person hat diese Rolle (Kai Beispiel)")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Küche und Pass");
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde geändert" })).toBeVisible();
  await expect(page.getByText("Küche und Pass", { exact: true })).toBeVisible();

  // Free the role, then delete it.
  await db
    .update(schema.userRestaurants)
    .set({ customRoleId: null })
    .where(eq(schema.userRestaurants.userId, kai.user.id));
  await page.reload();
  const renamed = page.getByRole("region", { name: "Eigene Rollen" }).getByRole("listitem");
  await expect(renamed).toContainText("Niemandem zugewiesen");
  await renamed.getByRole("button", { name: "Rolle Küche und Pass löschen" }).click();
  await page.getByRole("group", { name: "Rolle „Küche und Pass“ löschen?" }).getByRole("button", { name: "Rolle löschen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde gelöscht" })).toBeVisible();
  await expect(page.getByText("Noch keine eigene Rolle angelegt.")).toBeVisible();
});

test("a custom role is copied to another restaurant the owner manages", async ({ page, context }) => {
  const home = await ownedHome();
  const second = await createRestaurant({ name: "Zweites Haus am Marktplatz" });
  const elsewhere = await createRestaurant({ name: "Nur Empfang hier" });
  await addMember(home.owner.user.id, second.id, "restaurant_owner");
  await addMember(home.owner.user.id, elsewhere.id, "host");
  await db.insert(schema.customRoles).values({
    restaurantId: home.restaurant.id,
    name: "Aushilfe Kasse",
    description: "",
    permissions: ["reservations.read", "loyalty.scan", "loyalty.stamp", "settings.read"],
  });

  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/roles");
  await page.getByRole("button", { name: "Rolle Aushilfe Kasse in ein anderes Restaurant kopieren" }).click();
  const panel = page.getByRole("group", { name: /Aushilfe Kasse.* in ein anderes Restaurant kopieren/ });
  await expect(panel.getByRole("radio", { name: /Zweites Haus am Marktplatz/ })).toBeChecked();
  // Where the owner is only a host, roles cannot be managed.
  await expect(panel.getByRole("radio", { name: /Nur Empfang hier/ })).toBeDisabled();
  await expect(panel).toContainText("darf keine Rollen verwalten");
  await expectNoHorizontalOverflow(page);
  await snap(page, "roles-copy", { full: true });
  await panel.getByRole("button", { name: "Rolle kopieren" }).click();
  await expect(page.getByRole("status").filter({ hasText: "gibt es jetzt auch in Zweites Haus am Marktplatz" })).toBeVisible();

  const copied = await db.select().from(schema.customRoles).where(eq(schema.customRoles.restaurantId, second.id));
  expect(copied.map((r) => r.name)).toEqual(["Aushilfe Kasse"]);
  expect([...(copied[0].permissions as string[])].sort()).toEqual(
    ["loyalty.scan", "loyalty.stamp", "reservations.read", "settings.read"].sort(),
  );

  // A second copy under the same name is refused in German.
  await page.getByRole("button", { name: "Rolle Aushilfe Kasse in ein anderes Restaurant kopieren" }).click();
  const again = page.getByRole("group", { name: /Aushilfe Kasse.* in ein anderes Restaurant kopieren/ });
  await again.getByRole("button", { name: "Rolle kopieren" }).click();
  await expect(again.getByRole("alert")).toHaveText(/Eine Rolle mit diesem Namen gibt es in diesem Restaurant schon/);
});

test("permissions somebody does not hold are listed as unavailable, with the reason", async ({ page, context }) => {
  const home = await ownedHome();
  const deputy = await member(home, "viewer", "Vera");
  const [role] = await db
    .insert(schema.customRoles)
    .values({
      restaurantId: home.restaurant.id,
      name: "Vertretung",
      description: "",
      permissions: ["reservations.read", "settings.read", "staff.read", "staff.manage", "roles.manage"],
    })
    .returning();
  await db
    .update(schema.userRestaurants)
    .set({ customRoleId: role.id })
    .where(eq(schema.userRestaurants.userId, deputy.user.id));

  await loginAs(context, deputy.email, deputy.password);
  await page.goto("/admin/settings/roles");
  await page.getByRole("button", { name: "Eigene Rolle anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Eigene Rolle anlegen" })).toBeVisible();

  // Held: offered. Not held: named with the reason, not selectable.
  await expect(page.getByLabel("Tagesplan ansehen (Reservierungen von heute)")).toBeEnabled();
  await expect(page.getByLabel("Tarif, Verbrauch und Rechnungen ansehen")).toHaveCount(0);
  const billing = page.getByRole("group", { name: "Abrechnung" });
  await expect(billing).toContainText("Nicht verfügbar:");
  await expect(billing).toContainText("Tarif, Verbrauch und Rechnungen ansehen");
  await expect(billing).toContainText("Sie haben diese Berechtigung selbst nicht");

  // A template only brings what the person holds.
  await page.getByLabel("Ausgangspunkt").selectOption("host");
  await expect(page.getByText(/ohne \d+ Berechtigungen, die Sie selbst nicht haben/)).toBeVisible();
  await expect(page.getByText("2 Berechtigungen ausgewählt")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "roles-unavailable", { full: true });

  // The server refuses the same thing.
  const res = await page.request.post("/api/admin/roles", {
    data: { name: "Zu viel", permissions: ["billing.read"] },
  });
  expect(res.status()).toBe(403);
  expect((await res.json()).code).toBe("CANNOT_GRANT");
});

test("a manager can read the roles but not change them", async ({ page, context }) => {
  const home = await ownedHome();
  const manager = await member(home, "manager", "Mehmet");
  await loginAs(context, manager.email, manager.password);
  await page.goto("/admin/settings/roles");
  await expect(page.getByRole("heading", { name: "Eingebaute Rollen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Eigene Rolle anlegen" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /als Vorlage/ })).toHaveCount(0);
});

// ── Devices ──────────────────────────────────────────────────────────

test("pairing asks what the device may do and stores the choice", async ({ page, context, issues }) => {
  const home = await ownedHome();
  const lotte = await member(home, "host", "Lotte");
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/staff-app");
  await expect(page.getByText("Ein Gerät bekommt nie Zugriff auf Abrechnung, API-Schlüssel, Webhooks, Team, Rollen oder Einstellungen")).toBeVisible();

  await page.getByRole("button", { name: /Lotte Beispiel/ }).click();
  await expect(page.getByText("Rolle in diesem Restaurant: Empfang")).toBeVisible();
  await page.getByRole("button", { name: "Neues Gerät anmelden" }).click();

  for (const preset of ["Service", "Empfang", "Leitung", "Eigene Auswahl"]) {
    await expect(page.getByRole("radio", { name: preset, exact: true })).toBeVisible();
  }
  // A host's device starts with everything the role allows on a device.
  await expect(page.getByRole("radio", { name: "Empfang", exact: true })).toBeChecked();
  await page.getByRole("radio", { name: "Service", exact: true }).check();
  await expect(page.getByText("Das Gerät kann damit, zusammen mit der Rolle Empfang von Lotte Beispiel:")).toBeVisible();
  await expect(page.getByText("Tagesplan ansehen, Status ändern")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "devices-pairing", { full: true });
  await page.getByRole("button", { name: "QR-Code erzeugen" }).click();
  await expect(page.getByAltText("QR-Code für die Anmeldung in der Staff App")).toBeVisible();
  await expect(page.getByText("Das Gerät bekommt den Umfang „Service“.")).toBeVisible();

  const tokens = await db
    .select()
    .from(schema.staffLoginTokens)
    .where(eq(schema.staffLoginTokens.userId, lotte.user.id));
  expect(tokens).toHaveLength(1);
  expect([...(tokens[0].permissions as string[])].sort()).toEqual(
    [
      "loyalty.scan",
      "loyalty.stamp",
      "reservations.read",
      "reservations.status",
      "settings.read",
      "tables.read",
      "tables.set_status",
    ].sort(),
  );
  expect(issues.all()).toEqual([]);
});

test("a device shows what it can do and whose role it uses, and its set can be changed", async ({
  page,
  context,
}) => {
  const home = await ownedHome();
  const lotte = await member(home, "host", "Lotte");
  const device = await pairDevice(lotte.user.id, home.restaurant.id);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/staff-app");
  await page.getByRole("button", { name: /Lotte Beispiel/ }).click();

  const item = page.getByRole("listitem").filter({ hasText: "Testgerät" });
  await expect(item).toContainText("Umfang: Leitung");
  await expect(item).toContainText("arbeitet mit der Rolle Empfang von Lotte Beispiel");
  await item.getByText("Was dieses Gerät kann").click();
  await expect(item).toContainText("Ansehen, Tischstatus ändern");
  await expect(item).not.toContainText("Abrechnung");

  // Narrow it to an own selection.
  await item.getByRole("button", { name: "Rechte ändern" }).click();
  await expect(item.getByRole("radio", { name: "Leitung", exact: true })).toBeChecked();
  await item.getByRole("radio", { name: "Eigene Auswahl", exact: true }).check();
  // What the role does not allow is named, not offered.
  await expect(item).toContainText("Die Rolle Empfang von Lotte Beispiel erlaubt das nicht.");
  await expect(item.getByLabel("Tische, Bereiche und Tags anlegen, bearbeiten und löschen")).toHaveCount(0);
  await item.getByRole("group", { name: "Gäste" }).getByRole("button", { name: "Gäste: nichts auswählen" }).click();
  await item.getByLabel("Auswertungen ansehen").uncheck();
  await expectNoHorizontalOverflow(page);
  await snap(page, "devices-own-selection", { full: true });
  await item.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Eigene Auswahl" })).toBeVisible();
  await expect(item).toContainText("Umfang: Eigene Auswahl");

  // The device itself now holds less, from its next request on.
  const me = (await (await staffRequest(device.token, "/api/admin/me")).json()) as { permissions: string[] };
  expect(me.permissions).not.toContain("guests.read");
  expect(me.permissions).not.toContain("analytics.read");
  expect(me.permissions).toContain("reservations.update");

  // Back to a preset.
  await item.getByRole("button", { name: "Rechte ändern" }).click();
  await item.getByRole("radio", { name: "Service", exact: true }).check();
  await item.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(item).toContainText("Umfang: Service");
  await snap(page, "devices-list", { full: true });
  const after = (await (await staffRequest(device.token, "/api/admin/me")).json()) as { permissions: string[] };
  expect(after.permissions).not.toContain("reservations.update");
  expect(after.permissions).toContain("reservations.status");
});

test("a device is renamed, locked and removed with a question in the page, not a browser dialog", async ({
  page,
  context,
}) => {
  const home = await ownedHome();
  const lotte = await member(home, "host", "Lotte");
  const device = await pairDevice(lotte.user.id, home.restaurant.id);
  await loginAs(context, home.owner.email, home.owner.password);
  // Any browser dialog would be a regression.
  page.on("dialog", (dialog) => {
    throw new Error(`unexpected ${dialog.type()}: ${dialog.message()}`);
  });
  await page.goto("/admin/staff-app");
  await page.getByRole("button", { name: /Lotte Beispiel/ }).click();
  const item = page.getByRole("listitem").filter({ hasText: "Umfang:" });

  await item.getByRole("button", { name: "Umbenennen" }).click();
  const rename = item.getByRole("group", { name: "Testgerät umbenennen" });
  await expect(rename.getByLabel("Name des Geräts")).toBeFocused();
  await rename.getByLabel("Name des Geräts").fill("Tablet am Empfang, Erdgeschoss links neben der Garderobe");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Das Gerät heißt jetzt" })).toBeVisible();
  await expect(item).toContainText("Tablet am Empfang, Erdgeschoss links neben der Garderobe");
  await expectNoHorizontalOverflow(page);

  // Cancelling a question changes nothing.
  await item.getByRole("button", { name: "Sperren" }).click();
  await item.getByRole("group", { name: /sperren\?/ }).getByRole("button", { name: "Abbrechen" }).click();
  expect((await staffRequest(device.token, "/api/admin/me")).status).toBe(200);

  await item.getByRole("button", { name: "Sperren" }).click();
  const lock = item.getByRole("group", { name: /sperren\?/ });
  await expect(lock).toContainText("wird sofort abgemeldet");
  await lock.getByRole("button", { name: "Gerät sperren" }).click();
  await expect(item).toContainText("Gesperrt");
  expect((await staffRequest(device.token, "/api/admin/me")).status).toBe(401);
  await expect(item.getByRole("button", { name: "Neu anmelden" })).toHaveCount(0);

  await item.getByRole("button", { name: /entfernen$/ }).click();
  await item.getByRole("group", { name: /entfernen\?/ }).getByRole("button", { name: "Gerät entfernen" }).click();
  await expect(page.getByText("Für Lotte Beispiel ist noch kein Gerät angemeldet.")).toBeVisible();
});

test("nobody pairs a device for somebody with more rights", async ({ page, context }) => {
  const home = await ownedHome();
  const manager = await member(home, "manager", "Mehmet");
  await loginAs(context, manager.email, manager.password);
  await page.goto("/admin/staff-app");
  await page.getByRole("button", { name: new RegExp(home.owner.user.lastName) }).click();
  await expect(page.getByText("hat in diesem Restaurant mehr Rechte als Sie")).toBeVisible();
  await expect(page.getByRole("button", { name: "Neues Gerät anmelden" })).toHaveCount(0);
  const res = await page.request.post("/api/admin/staff-app/generate", { data: { userId: home.owner.user.id } });
  expect(res.status()).toBe(403);
  expect((await res.json()).code).toBe("CANNOT_MANAGE_MEMBER");
});

// ── API keys ─────────────────────────────────────────────────────────

test("an API key is created with one scope, shown once, works inside that scope only, and can be revoked", async ({
  page,
  context,
  issues,
}) => {
  const home = await ownedHome();
  const slug = home.restaurant.slug;
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/api-keys");
  await expect(page.getByText("Für dieses Restaurant gibt es noch keinen API-Schlüssel.")).toBeVisible();

  await page.getByRole("button", { name: "Schlüssel erstellen" }).click();
  const form = page.getByRole("group", { name: "Schlüssel erstellen" });
  // Both read calls of the public API are preselected.
  await expect(form.getByLabel("API: Restaurantprofil und Öffnungszeiten abrufen")).toBeChecked();
  await expect(form.getByLabel("API: freie Zeiten abrufen")).toBeChecked();
  await form.getByRole("button", { name: "Schlüssel erstellen" }).click();
  await expect(form).toContainText("Bitte geben Sie dem Schlüssel einen Namen.");
  await form.getByLabel("Name").fill("Öffnungszeiten für die Website");
  await form.getByLabel("API: freie Zeiten abrufen").uncheck();
  await expectNoHorizontalOverflow(page);
  await snap(page, "keys-form", { full: true });
  await form.getByRole("button", { name: "Schlüssel erstellen" }).click();

  const shown = page.getByRole("group", { name: "Neuer API-Schlüssel" });
  await expect(shown).toContainText("nur dieses eine Mal angezeigt");
  const key = (await shown.getByTestId("api-key-plaintext").innerText()).trim();
  expect(key).toMatch(/^plz_live_[A-Za-z0-9_-]{20,}$/);
  await expect(shown.getByRole("button", { name: "Schlüssel kopieren" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "keys-shown-once", { full: true });

  // Inside the scope, outside the scope, another restaurant.
  expect((await apiKeyRequest(key, "/api/v1/restaurants")).status).toBe(200);
  expect((await apiKeyRequest(key, `/api/v1/restaurant/${slug}/info`)).status).toBe(200);
  const outside = await apiKeyRequest(key, `/api/v1/restaurant/${slug}/availability?date=2030-01-01&partySize=2`);
  expect(outside.status).toBe(403);

  await shown.getByRole("button", { name: "Ich habe den Schlüssel gespeichert" }).click();
  await expect(page.getByTestId("api-key-plaintext")).toHaveCount(0);
  await expect(page.getByText(key)).toHaveCount(0);

  const item = page.getByRole("list", { name: "Aktive Schlüssel" }).getByRole("listitem");
  await expect(item).toContainText("Öffnungszeiten für die Website");
  await expect(item).toContainText("Darf: Restaurantprofil und Öffnungszeiten abrufen");
  await expect(item).toContainText("kein Ablaufdatum");
  await page.reload();
  await expect(page.getByRole("list", { name: "Aktive Schlüssel" })).toContainText("zuletzt verwendet: gerade eben");

  // Revoke.
  await page.getByRole("button", { name: "Schlüssel Öffnungszeiten für die Website widerrufen" }).click();
  const confirm = page.getByRole("group", { name: /widerrufen\?/ });
  await expect(confirm).toContainText("bekommen sofort keine Daten mehr");
  await confirm.getByRole("button", { name: "Schlüssel widerrufen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde widerrufen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Widerrufen oder abgelaufen" })).toBeVisible();
  await expect(page.getByText("Zurzeit ist kein Schlüssel aktiv.")).toBeVisible();
  expect((await apiKeyRequest(key, "/api/v1/restaurants")).status).toBe(401);
  expect(issues.all()).toEqual([]);
});

test("an API key can carry an expiry date", async ({ page, context }) => {
  const home = await ownedHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/api-keys");
  await page.getByRole("button", { name: "Schlüssel erstellen" }).click();
  const form = page.getByRole("group", { name: "Schlüssel erstellen" });
  await form.getByLabel("Name").fill("Kassensystem");
  await form.getByLabel("Ablaufdatum (optional)").fill("2031-03-15");
  await form.getByRole("button", { name: "Schlüssel erstellen" }).click();
  await page.getByRole("button", { name: "Ich habe den Schlüssel gespeichert" }).click();
  await expect(page.getByRole("list", { name: "Aktive Schlüssel" })).toContainText("läuft ab am 15.03.2031");
});

test("a host has no way to the team, the roles or the API keys", async ({ page, context }) => {
  const home = await ownedHome();
  const host = await member(home, "host", "Lotte");
  await loginAs(context, host.email, host.password);
  for (const [path, label] of [
    ["/admin/settings/team", "Team"],
    ["/admin/settings/roles", "Rollen"],
    ["/admin/settings/api-keys", "API-Schlüssel"],
    ["/admin/settings/tables", "Tische & Raumplan"],
    ["/admin/staff-app", "Staff App"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: `Kein Zugriff auf ${label}` })).toBeVisible();
  }
  await page.goto("/admin/settings");
  const sections = page.getByRole("navigation", { name: "Bereiche der Einstellungen" });
  await expect(sections.getByRole("button", { name: "Mein Konto" })).toBeVisible();
  await expect(sections.getByRole("link")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("the settings sections lead to the team, the roles and the keys and back", async ({ page, context }) => {
  const home = await ownedHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings");
  const sections = page.getByRole("navigation", { name: "Bereiche der Einstellungen" });
  await sections.getByRole("link", { name: "Team" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\/team$/);
  await expect(sections.getByRole("link", { name: "Team" })).toHaveAttribute("aria-current", "page");
  await sections.getByRole("link", { name: "Rollen" }).click();
  await expect(page.getByRole("heading", { name: "Eingebaute Rollen" })).toBeVisible();
  await sections.getByRole("link", { name: "API-Schlüssel" }).click();
  await expect(page.getByRole("heading", { name: "API-Schlüssel", exact: true })).toBeVisible();
  await sections.getByRole("link", { name: "Mein Konto" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\?tab=account$/);
  await expect(page.getByRole("heading", { name: "Mein Profil" })).toBeVisible();
  await expect(page.getByTestId("account-role")).toContainText("Inhaber");
});
