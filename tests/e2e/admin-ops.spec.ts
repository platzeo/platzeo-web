import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { expect, loginAs, test, type Page } from "./fixtures";

// What was left of the daily-operations screens after their independent
// check (`.full-pass/verify/admin-ops.md`): errors that were drawn out of
// sight on a phone (VO-02), a failed load counted as an empty day (AO-18),
// touch targets tied to the phone breakpoint (AO-33), the phone menu
// (AO-32), a request confirmed without a table (N-09) and a declined request
// shown as cancelled (VO-03).

const today = todayStr();

/** Inside an organisation: without one every admin page logs a failed billing request. */
async function createHome(): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Wirtshaus Probe GmbH");
  return createOwnedRestaurant({ orgId: org.id });
}

async function addReservation(
  home: OwnedRestaurant,
  values: Partial<typeof schema.reservations.$inferInsert> = {},
) {
  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId: home.restaurant.id,
      firstName: "Greta",
      lastName: "Probe",
      email: uniqueEmail("greta"),
      phone: "0151 5550170",
    })
    .returning();
  const [reservation] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      tableId: home.tables[0].id,
      date: today,
      time: "19:00",
      partySize: 2,
      status: "confirmed",
      source: "phone",
      ...values,
    })
    .returning();
  return reservation;
}

const drawer = (page: Page) => page.locator('div:not([inert]) > [role="dialog"]');
const rows = (page: Page) => page.locator("main ul li button");
const statusOf = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0].status;

/** Scrolls every scrolling part of the dialog to its end, as a thumb does on the way to the button. */
async function scrollToEnd(dialog: ReturnType<Page["getByRole"]>) {
  await dialog.evaluate((d) => {
    for (const e of Array.from(d.querySelectorAll<HTMLElement>("*"))) {
      if (e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== "visible") e.scrollTop = e.scrollHeight;
    }
  });
}

test("a failed submit of a new reservation says so where the user is looking (VO-02)", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await page.getByRole("button", { name: "Neue Reservierung" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Reservierung anlegen" });
  const submit = dialog.getByRole("button", { name: "Reservierung anlegen" });

  // Nothing filled in, the sheet scrolled to its end: the hint is above the
  // button and the first field that needs a look comes into view.
  await scrollToEnd(dialog);
  await submit.click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Bitte prüfen Sie die markierten Felder" })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByLabel("Vorname")).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("Vorname ist erforderlich")).toBeInViewport({ ratio: 1 });

  await dialog.getByLabel("Vorname").fill("Bernd");
  await dialog.getByLabel("Nachname").fill("Hofmann");
  await dialog.getByLabel("Telefon").fill("069 123456");
  await expect(dialog.getByText("Bitte prüfen Sie die markierten Felder")).toHaveCount(0);

  // The server refuses: the message is on screen, the input is kept.
  await page.route("**/api/admin/reservations", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })
      : route.continue(),
  );
  await scrollToEnd(dialog);
  await submit.click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByLabel("Vorname")).toHaveValue("Bernd");
  await expect(submit).toBeInViewport({ ratio: 1 });
});

test("a walk-in the server refuses says so on screen (VO-02)", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");
  await page.getByRole("button", { name: "Walk-in platzieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Walk-in platzieren" });
  await page.route("**/api/admin/reservations", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })
      : route.continue(),
  );
  const card = dialog.locator("button.rounded-xl").first();
  await card.scrollIntoViewIfNeeded();
  await card.click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" })).toBeInViewport({ ratio: 1 });
});

test("the dashboard does not count a day that failed to load as an empty day (AO-18)", async ({ page, context }) => {
  const home = await createHome();
  await addReservation(home);
  await addReservation(home, { time: "20:00", partySize: 4, status: "pending" });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.route("**/api/admin/reservations?date=*", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }),
  );
  await page.goto("/admin/dashboard");
  const figures = page.locator("main > div").first();
  await expect(figures).toContainText("nicht geladen");
  // "0 Reservierungen", "0 Gäste" and "0 Offene Anfragen" would be an empty day.
  expect((await figures.innerText()).replace(/\s+/g, " ")).not.toMatch(/\b0 (Reservierungen|Gäste|Offene Anfragen)/);
  await expect(page.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" })).toBeVisible();

  await page.unroute("**/api/admin/reservations?date=*");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(figures).toContainText("heute aktiv");
  expect((await figures.innerText()).replace(/\s+/g, " ")).toMatch(/2 Reservierungen heute aktiv 6 Gäste/);
  expect((await figures.innerText()).replace(/\s+/g, " ")).toMatch(/1 Offene Anfragen/);
});

test("the table pages show a failed load instead of zero tables (AO-18)", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.route("**/api/admin/tables", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })
      : route.continue(),
  );
  for (const path of ["/admin/tables", "/admin/settings/tables"]) {
    await page.goto(path);
    await expect(page.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" })).toBeVisible();
    await expect(page.getByText(/\b0 Tische/)).toHaveCount(0);
  }
});

test("header actions are finger-sized on a touch screen and compact with a mouse (AO-33)", async ({ page, context }, testInfo) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  const touch = testInfo.project.name !== "desktop";
  for (const path of ["/admin/dashboard", "/admin/reservations", "/admin/tables"]) {
    await page.goto(path);
    const header = page.locator("header").first();
    const controls = [
      header.getByRole("button", { name: "Walk-in platzieren" }),
      header.getByRole("button", { name: "Neue Reservierung" }),
      header.getByRole("button", { name: /^Benachrichtigungen/ }),
      // On a phone the view switch lies in the "Weitere Aktionen" menu (AR-05).
      ...(path === "/admin/tables"
        ? testInfo.project.name === "phone"
          ? [header.getByRole("button", { name: "Weitere Aktionen" })]
          : [header.getByRole("button", { name: "Liste" }), header.getByRole("button", { name: "Raumplan" })]
        : []),
    ];
    for (const control of controls) {
      const box = (await control.boundingBox())!;
      if (touch) {
        expect(box.height, `${path}: ${await control.getAttribute("aria-label")}`).toBeGreaterThanOrEqual(43.5);
        expect(box.width).toBeGreaterThanOrEqual(43.5);
      } else {
        expect(box.height).toBeLessThanOrEqual(40);
      }
    }
  }
  // 16 px text in the search field, or iOS zooms the page on focus.
  await page.goto("/admin/reservations");
  const size = await page
    .getByLabel("Reservierungen durchsuchen")
    .evaluate((input) => parseFloat(getComputedStyle(input).fontSize));
  expect(size).toBe(touch ? 16 : 14);
});

test("the phone menu closes with Escape and is out of reach while closed (AO-32)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the menu is an overlay below 768 px only");
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");
  const menu = page.locator("aside");

  await expect(menu).toBeHidden();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("aside"))).toBe(false);
  }

  await page.getByRole("button", { name: "Menü öffnen" }).click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "Menü schließen" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Menü öffnen" })).toBeFocused();
});

test("a request without a table asks before it is confirmed (N-09)", async ({ page, context }) => {
  const home = await createHome();
  const request = await addReservation(home, { status: "pending", tableId: null, partySize: 10 });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await rows(page).first().click();

  await drawer(page).getByRole("button", { name: "Bestätigen", exact: true }).click();
  await expect(drawer(page).getByText("noch kein Tisch gewählt")).toBeVisible();
  expect(await statusOf(request.id)).toBe("pending");

  // The table picker first …
  await drawer(page).getByRole("button", { name: "Tisch wählen" }).click();
  await expect(drawer(page).getByRole("button", { name: "Speichern" })).toBeVisible();
  await drawer(page).getByRole("button", { name: "Abbrechen" }).click();

  // … or knowingly without one.
  await drawer(page).getByRole("button", { name: "Bestätigen", exact: true }).click();
  await drawer(page).getByRole("button", { name: "Ohne Tisch bestätigen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "ohne Tisch bestätigt" })).toBeVisible();
  expect(await statusOf(request.id)).toBe("confirmed");
});

test("a declined request is shown as declined and goes back to an open request (VO-03)", async ({ page, context }) => {
  const home = await createHome();
  const request = await addReservation(home, { status: "pending", date: addDaysStr(today, 3) });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto(`/admin/reservations?date=${request.date}&reservation=${request.id}`);

  await drawer(page).getByRole("button", { name: "Ablehnen" }).click();
  await drawer(page).getByRole("button", { name: "Ja, ablehnen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Anfrage abgelehnt" })).toBeVisible();
  expect(await statusOf(request.id)).toBe("cancelled");

  // Later: the list and the drawer call it what it is.
  await expect(rows(page).first()).toContainText(/Abgelehnt/i);
  await rows(page).first().click();
  await expect(drawer(page)).toContainText(/Abgelehnt/i);
  await expect(drawer(page).getByRole("button", { name: "Stornierung zurücknehmen" })).toHaveCount(0);

  await drawer(page).getByRole("button", { name: "Ablehnung zurücknehmen" }).click();
  await expect(drawer(page).getByText("Die Anfrage ist dann wieder offen")).toBeVisible();
  await drawer(page).getByRole("button", { name: "Ja, zurücknehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Die Anfrage ist wieder offen" })).toBeVisible();
  expect(await statusOf(request.id)).toBe("pending");
});

test("the calendar says when its reservations did not load (AO-18)", async ({ page, context }) => {
  const home = await createHome();
  await addReservation(home);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.route("**/api/admin/reservations/week*", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }),
  );
  await page.goto("/admin/calendar");
  const failed = page.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" });
  for (const view of ["Woche", "Tag", "Monat", "Belegung"]) {
    await page.getByRole("tab", { name: view, exact: true }).first().click();
    await expect(failed).toBeVisible();
    // Neither a week of closed days nor an empty day.
    await expect(page.locator("main").getByText("Geschlossen")).toHaveCount(0);
    await expect(page.locator("main").getByText(/\b0 Reservierungen/)).toHaveCount(0);
  }

  await page.unroute("**/api/admin/reservations/week*");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(failed).toHaveCount(0);
  await page.getByRole("tab", { name: "Tag", exact: true }).first().click();
  await expect(page.locator("main")).toContainText("Probe");
});
