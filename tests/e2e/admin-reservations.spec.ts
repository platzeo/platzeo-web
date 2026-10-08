import { eq } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

// The reservation list, the drawer and the dialogs a host works with all
// day, at desktop, tablet and phone width (findings AO-01, AO-02, AO-04,
// AO-08, AO-12, AO-13, AO-14, AO-15 and AO-18 of the admin audit).

const today = todayStr();

/**
 * A restaurant with its owner, inside an organisation: one without answers
 * 409 for its billing state on every admin page, which the `issues` fixture
 * reports as a console error.
 */
async function createHome(): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Wirtshaus Probe GmbH");
  return createOwnedRestaurant({ orgId: org.id });
}

/** A day that is as full as a real one: `count` reservations from 11:00 on. */
async function fillDay(home: OwnedRestaurant, count: number) {
  const guests = await db
    .insert(schema.guests)
    .values(
      Array.from({ length: count }, (_, i) => ({
        restaurantId: home.restaurant.id,
        firstName: `Gast${String(i + 1).padStart(2, "0")}`,
        lastName: "Probe",
        email: uniqueEmail(`gast${i}`),
        phone: `0151 55501${String(i).padStart(2, "0")}`,
      })),
    )
    .returning();
  return db
    .insert(schema.reservations)
    .values(
      guests.map((guest, i) => ({
        restaurantId: home.restaurant.id,
        guestId: guest.id,
        // Every third one has no table yet.
        tableId: i % 3 === 2 ? null : home.tables[i % 2].id,
        date: today,
        time: `${String(11 + Math.floor(i / 3)).padStart(2, "0")}:${["00", "20", "40"][i % 3]}`,
        partySize: 2 + (i % 3),
        durationMinutes: 15,
        status: "confirmed" as const,
        source: "phone" as const,
      })),
    )
    .returning();
}

const rows = (page: Page) => page.locator("main ul li button");
const drawer = (page: Page) => page.locator('div:not([inert]) > [role="dialog"]');

test("the reservation list shows every guest and scrolls to the last row", async ({ page, context, issues }) => {
  const home = await createHome();
  await fillDay(home, 25);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await expect(rows(page)).toHaveCount(25);

  // Who it is must be readable in every row, at every width (AO-04).
  const names = await rows(page).evaluateAll((buttons) =>
    buttons.map((b) => {
      const p = Array.from(b.querySelectorAll("p")).find((el) => (el as HTMLElement).offsetParent !== null);
      return { text: p?.textContent?.trim() ?? "", width: Math.round(p?.getBoundingClientRect().width ?? 0) };
    }),
  );
  for (const name of names) {
    expect(name.text).toMatch(/^Gast\d\d Probe/);
    expect(name.width).toBeGreaterThan(60);
  }

  // The list is longer than the screen: something has to scroll (AO-01).
  const last = rows(page).last();
  await expect(last).not.toBeInViewport();
  const scrolled = await last.evaluate((el) => {
    let p = el.parentElement;
    while (p) {
      const style = getComputedStyle(p);
      if (/(auto|scroll)/.test(style.overflowY) && p.scrollHeight > p.clientHeight + 4) {
        p.scrollTop = p.scrollHeight;
        return true;
      }
      p = p.parentElement;
    }
    return false;
  });
  expect(scrolled, "a scrolling parent of the list").toBe(true);
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(last).toContainText("Gast25 Probe");

  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("a reservation is edited from the drawer", async ({ page, context }) => {
  const home = await createHome();
  const [reservation] = await fillDay(home, 1);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await rows(page).first().click();

  await drawer(page).getByRole("button", { name: "Bearbeiten" }).click();
  await drawer(page).getByLabel("Uhrzeit").fill("20:15");
  await drawer(page).getByLabel("Eine Person mehr").click();
  await drawer(page).getByLabel("Notizen").fill("Fensterplatz, Hochstuhl");
  await drawer(page).getByLabel("Anlass").selectOption("Geburtstag");
  // Every control of the form is reachable on a phone as well.
  await expect(drawer(page).getByRole("button", { name: "Speichern" })).toBeVisible();
  await drawer(page).getByRole("button", { name: "Speichern" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Änderungen gespeichert" })).toBeVisible();
  await expect(drawer(page)).toContainText("20:15 Uhr");
  await expect(drawer(page)).toContainText("Fensterplatz, Hochstuhl");
  const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservation.id));
  expect(row).toMatchObject({ time: "20:15:00", partySize: 3, notes: "Fensterplatz, Hochstuhl", occasion: "Geburtstag" });
});

test("cancelling asks first and can be taken back", async ({ page, context }) => {
  const home = await createHome();
  const [reservation] = await fillDay(home, 1);
  const status = async () =>
    (await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservation.id)))[0].status;
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await rows(page).first().click();

  await drawer(page).getByRole("button", { name: "Stornieren" }).click();
  await expect(drawer(page).getByText("Reservierung stornieren?")).toBeVisible();
  expect(await status()).toBe("confirmed");

  await drawer(page).getByRole("button", { name: "Ja, stornieren" }).click();
  const notice = page.getByRole("status").filter({ hasText: "Reservierung storniert" });
  await expect(notice).toBeVisible();
  expect(await status()).toBe("cancelled");

  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Zurückgenommen" })).toBeVisible();
  expect(await status()).toBe("confirmed");
});

test("a read-only role gets no buttons it cannot use", async ({ page, context, issues }) => {
  const home = await createHome();
  await fillDay(home, 2);
  const viewer = await createUser({ role: "viewer", restaurantId: home.restaurant.id });
  await loginAs(context, viewer.email, viewer.password);
  await page.goto("/admin/reservations");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Neue Reservierung" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Walk-in platzieren" })).toHaveCount(0);

  await rows(page).first().click();
  await expect(drawer(page)).toContainText("Gast01 Probe");
  for (const name of ["Bearbeiten", "Tisch ändern", "Gast erschienen", "Stornieren", "No-Show markieren"]) {
    await expect(drawer(page).getByRole("button", { name })).toHaveCount(0);
  }
  // No empty "E-Mail" and "Telefon" rows for a role that may not see contact data.
  await expect(drawer(page).getByText("E-Mail", { exact: true })).toHaveCount(0);
  expect(issues.all()).toEqual([]);
});

test("a caller is entered with a name and a phone number", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await page.getByRole("button", { name: "Neue Reservierung" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Reservierung anlegen" });
  const submit = dialog.getByRole("button", { name: "Reservierung anlegen" });

  // The button is there without scrolling, on a phone too (AO-15).
  await expect(submit).toBeInViewport({ ratio: 1 });

  await submit.click();
  await expect(dialog.getByText("Bitte E-Mail oder Telefonnummer angeben").first()).toBeVisible();

  await dialog.getByLabel("Vorname").fill("Bernd");
  await dialog.getByLabel("Nachname").fill("Hofmann");
  await dialog.getByLabel("Telefon").fill("069 123456");
  await dialog.getByLabel("Personen").fill("14");

  // Escape does not throw the entry away (AO-32).
  await page.keyboard.press("Escape");
  await expect(page.getByText("Ihre Eingaben sind noch nicht gespeichert")).toBeVisible();
  await page.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(dialog.getByLabel("Vorname")).toHaveValue("Bernd");

  await submit.click();
  await expect(page.getByRole("status").filter({ hasText: "angelegt" })).toBeVisible();
  const guests = await db.select().from(schema.guests).where(eq(schema.guests.restaurantId, home.restaurant.id));
  expect(guests.map((g) => `${g.firstName} ${g.lastName}`)).toEqual(["Bernd Hofmann"]);
  const made = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ partySize: 14, status: "confirmed", source: "phone" });
});

test("a failed load is not shown as an empty day", async ({ page, context }) => {
  const home = await createHome();
  await fillDay(home, 3);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.route("**/api/admin/reservations?date=*", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }),
  );
  await page.goto("/admin/reservations");
  await expect(page.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" })).toBeVisible();
  await expect(page.getByText("keine Reservierungen")).toHaveCount(0);
  await expect(page.getByText("Internal Server Error")).toHaveCount(0);

  await page.unroute("**/api/admin/reservations?date=*");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(rows(page)).toHaveCount(3);
});

test("the header keeps its buttons and the bell on screen", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  for (const path of ["/admin/dashboard", "/admin/reservations", "/admin/tables"]) {
    await page.goto(path);
    const header = page.locator("header").first();
    await expect(header.getByRole("button", { name: /^Benachrichtigungen/ })).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole("button", { name: "Neue Reservierung" })).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole("button", { name: "Walk-in platzieren" })).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
  }
});
