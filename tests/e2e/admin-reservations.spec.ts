import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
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

test("the reservation list shows every guest and scrolls to the last row", { tag: ["@tablet", "@phone"] }, async ({ page, context, issues }) => {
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

test("a reservation is edited from the drawer", { tag: "@phone" }, async ({ page, context }) => {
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

test("a caller nobody knows needs a name and a number, and the form is ready for the next call", { tag: "@phone" }, async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await page.getByRole("button", { name: "Neue Reservierung" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Reservierung anlegen" });
  const submit = dialog.getByRole("button", { name: "Reservierung anlegen" });
  const guest = dialog.getByLabel("Gast", { exact: true });

  // The button is there without scrolling, on a phone too (AO-15).
  await expect(submit).toBeInViewport({ ratio: 1 });

  await dialog.getByLabel("Personen", { exact: true }).fill("14");
  await guest.fill("Bernd Hofmann");
  await submit.click();
  await expect(dialog.getByLabel("Telefon")).toBeFocused();
  await dialog.getByLabel("Telefon").fill("069 123456");

  // Escape does not throw the entry away (AO-32).
  await page.keyboard.press("Escape");
  await expect(page.getByText("Ihre Eingaben sind noch nicht gespeichert")).toBeVisible();
  await page.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(guest).toHaveValue("Bernd Hofmann");

  await submit.click();
  await expect(dialog.getByRole("status").filter({ hasText: "Bernd Hofmann" })).toContainText("14 Personen, ohne Tisch angelegt");
  await expect(guest).toHaveValue("");
  const [made] = await db
    .select()
    .from(schema.reservations)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
    .where(eq(schema.reservations.restaurantId, home.restaurant.id));
  expect(made.guests).toMatchObject({ firstName: "Bernd", lastName: "Hofmann", phone: "069 123456" });
  expect(made.reservations).toMatchObject({ partySize: 14, status: "confirmed", source: "phone" });
});

test("a known guest is booked with the keyboard alone", async ({ page, context }) => {
  const home = await createHome();
  const person = { restaurantId: home.restaurant.id, firstName: "Zoë", lastName: "Müller", email: uniqueEmail("zoe"), phone: "+49 611 1234567" };
  const [zoe] = await db.insert(schema.guests).values([person, { ...person, firstName: "Uwe", lastName: "Mühl", email: uniqueEmail("uwe"), phone: "0151 1" }]).returning();
  const day = addDaysStr(today, 1);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto(`/admin/reservations?date=${day}`);
  await page.getByRole("button", { name: "Neue Reservierung" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Reservierung anlegen" });
  await expect(dialog.getByLabel("Personen", { exact: true })).toBeFocused();

  // Enter goes on: persons, date, time, guest.
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Uhrzeit")).toBeFocused();
  await page.keyboard.type("1930");
  await page.keyboard.press("Enter");
  // By number, in another notation than the stored one.
  await page.keyboard.type("0611123");
  await expect(dialog.getByRole("option", { name: /Zoë Müller/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Gast", { exact: true })).toHaveValue(/Zoë Müller/);
  await page.keyboard.press("Enter");

  await expect(dialog.getByRole("status").filter({ hasText: "Zoë Müller" })).toContainText("Tisch T2 angelegt");
  await expect(dialog.getByLabel("Personen", { exact: true })).toBeFocused();
  const made = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ guestId: zoe.id, date: day, time: "19:30:00", partySize: 4, tableId: home.tables[1].id, phone: zoe.phone });

  // The number is the guest's until somebody changes it; without one it stays empty.
  await dialog.getByLabel("Gast", { exact: true }).fill("0611123");
  await dialog.getByRole("option", { name: /Zoë Müller/ }).click();
  const phone = dialog.getByLabel("Telefon für diese Reservierung");
  await expect(phone).toHaveValue(zoe.phone!);
  await phone.fill("");
  await dialog.getByRole("button", { name: "Reservierung anlegen" }).click();
  await expect(dialog.getByLabel("Gast", { exact: true })).toHaveValue("");
  const both = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
  expect(both.map((r) => r.phone).sort()).toEqual([zoe.phone, null].sort());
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

test("a change that meets somebody else's shows what is different and keeps the input", async ({ page, context }) => {
  const home = await createHome();
  const [reservation] = await fillDay(home, 1);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await rows(page).first().click();
  await drawer(page).getByRole("button", { name: "Bearbeiten" }).click();
  await drawer(page).getByLabel("Uhrzeit").fill("20:15");
  await drawer(page).getByLabel("Notizen").fill("Fensterplatz");

  // A colleague moves the same reservation meanwhile.
  await db
    .update(schema.reservations)
    .set({ time: "18:30", partySize: 4 })
    .where(eq(schema.reservations.id, reservation.id));
  await drawer(page).getByRole("button", { name: "Speichern" }).click();

  const alert = drawer(page).getByRole("alert");
  await expect(alert).toContainText("Diese Reservierung wurde inzwischen geändert.");
  await expect(alert).toContainText("Uhrzeit: 11:00 → 18:30");
  await expect(alert).toContainText("Personen: 2 → 4");
  await expect(drawer(page).getByLabel("Uhrzeit")).toHaveValue("20:15");
  await expect(drawer(page).getByLabel("Notizen")).toHaveValue("Fensterplatz");
  await expect(drawer(page).locator("#edit-reservation-party")).toHaveValue("4");

  // Saving again is a decision about what is on the screen now.
  await drawer(page).getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Änderungen gespeichert" })).toBeVisible();
  const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservation.id));
  expect(row).toMatchObject({ time: "20:15:00", partySize: 4, notes: "Fensterplatz" });
});
