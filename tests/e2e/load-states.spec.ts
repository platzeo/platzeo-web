import { eq } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant, createUser } from "../helpers/fixtures";
import { createFullRestaurant, createOrganisation } from "../helpers/roles";
import { expect, loginAs, test, type Page } from "./fixtures";

// A list that could not be loaded says so and offers "Erneut versuchen"; it
// never shows an empty state or a count, and a failed refresh keeps what was
// on screen (AO-18). Each test fails one request, looks for the message,
// lets the request through and retries.
// Also here: a notice does not stay over the next dialog (V2A-503), and the
// first-steps guide asks for Impressum and Datenschutz (S2GP-1).

const today = todayStr();

/** Fails every GET that `match` accepts until `heal()` is called. */
async function failing(page: Page, match: (url: URL) => boolean) {
  let broken = true;
  await page.route(
    (url) => match(url),
    (route) =>
      broken && route.request().method() === "GET"
        ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })
        : route.continue(),
  );
  return {
    heal: () => {
      broken = false;
    },
    break: () => {
      broken = true;
    },
  };
}

async function world(label: string) {
  const org = await createOrganisation("Wirtshaus Zustand GmbH");
  const rows = await createFullRestaurant(org.id, label);
  const owner = await createUser({ role: "restaurant_owner", restaurantId: rows.restaurant.id });
  return { ...rows, owner };
}

const retry = (scope: ReturnType<Page["locator"]>) => scope.getByRole("button", { name: "Erneut versuchen" });

/** "Raumplan" and "Liste" sit in the header's "Weitere Aktionen" menu on a phone (AR-05). */
async function showView(page: Page, view: "Raumplan" | "Liste") {
  const button = page.getByRole("button", { name: view, exact: true });
  if (await button.isVisible()) return button.click();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitemradio", { name: view }).click();
}

test("Tische: without the day's reservations no table is called marked by hand (AO-18)", async ({ page, context }) => {
  const w = await world("tische");
  // A party sits at the table.
  await db.update(schema.reservations).set({ status: "seated", time: "12:00" }).where(eq(schema.reservations.id, w.reservation.id));
  await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, w.table.id));
  await loginAs(context, w.owner.email, w.owner.password);
  const day = await failing(page, (url) => url.pathname === "/api/admin/reservations" && url.searchParams.get("date") === today);

  await page.goto("/admin/tables");
  for (const view of ["Raumplan", "Liste"] as const) {
    await showView(page, view);
    const message = page.getByTestId("tables-reservations-error");
    await expect(message).toBeVisible();
    await expect(message).toContainText("Der Server hat einen Fehler gemeldet");
    await expect(retry(message)).toBeVisible();
  }

  await page.locator("main").getByRole("button", { name: new RegExp(w.table.name) }).first().click();
  const panel = page.locator('div:not([inert]) > [role="dialog"]');
  await expect(panel.getByTestId("table-panel-reservations-error")).toBeVisible();
  await expect(panel.getByText("Von Hand als besetzt markiert")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /^Tisch freigeben/ })).toHaveCount(0);

  day.heal();
  await retry(panel).click();
  await expect(panel.getByText("Sitzt gerade am Tisch")).toBeVisible();
  await expect(panel.getByTestId("table-panel-reservations-error")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Tisch freigeben und Besuch abschließen" })).toBeVisible();
  await expect(page.getByTestId("tables-reservations-error")).toHaveCount(0);
});

test("month picker: says when the days with reservations did not load (AO-18)", async ({ page, context }) => {
  // The picker is a column of the wide layout only.
  const w = await world("monat");
  await loginAs(context, w.owner.email, w.owner.password);
  const summary = await failing(page, (url) => url.pathname === "/api/admin/reservations/summary");

  await page.goto("/admin/reservations");
  const message = page.getByTestId("picker-summary-error");
  await expect(message).toBeVisible();
  await expect(message).toContainText("konnte nicht geladen werden");

  summary.heal();
  await retry(message).click();
  await expect(message).toHaveCount(0);
});

test("calendar: says when the closed days did not load (AO-18)", async ({ page, context }) => {
  const w = await world("ruhetage");
  await loginAs(context, w.owner.email, w.owner.password);
  const closures = await failing(page, (url) => url.pathname === "/api/admin/shifts/closures");

  await page.goto("/admin/calendar");
  const message = page.getByTestId("closures-error");
  await expect(message).toBeVisible();
  await expect(message).toContainText("Die besonderen Tage konnten nicht geladen werden");
  // The line belongs to the page: it is there in every view.
  await page.getByRole("tab", { name: "Monat" }).click();
  await expect(message).toBeVisible();

  closures.heal();
  await retry(message).click();
  await expect(message).toHaveCount(0);
});

test("activity bookings: no count next to a failed load, and a failed refresh keeps the list (AO-18)", async ({ page, context }) => {
  const w = await world("buchungen");
  await loginAs(context, w.owner.email, w.owner.password);
  const list = await failing(page, (url) => url.pathname === "/api/admin/resource-bookings");

  await page.goto("/admin/resources?tab=bookings");
  const main = page.locator("main");
  const error = main.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" });
  await expect(error).toBeVisible();
  await expect(main.getByText(/\b0\sBuchungen/)).toHaveCount(0);
  await expect(main.getByText(/Keine kommenden Buchungen|Noch keine Buchungen/)).toHaveCount(0);

  list.heal();
  await retry(error).click();
  await expect(main.locator("p[aria-live]").first()).toContainText(/1\sBuchung/);
  const rows = main.locator("ul > li");
  await expect(rows).toHaveCount(1);

  // A change goes through, the refresh after it does not: the row stays.
  list.break();
  await main.getByRole("combobox", { name: /^Status der Buchung/ }).selectOption("confirmed");
  const stale = main.getByTestId("stale-line");
  await expect(stale).toBeVisible();
  await expect(stale).toContainText("Sie sehen den Stand von vorhin");
  await expect(rows).toHaveCount(1);
  await expect(main.locator("p[aria-live]").first()).toContainText(/1\sBuchung/);

  list.heal();
  await retry(stale).click();
  await expect(stale).toHaveCount(0);
  await expect(rows).toHaveCount(1);
});

test("webhooks: list and log offer a retry after a failed load (AO-18)", async ({ page, context }) => {
  const w = await world("webhooks");
  await loginAs(context, w.owner.email, w.owner.password);
  const hooks = await failing(page, (url) => url.pathname === "/api/admin/webhooks");
  const log = await failing(page, (url) => /^\/api\/admin\/webhooks\/[^/]+\/deliveries$/.test(url.pathname));

  await page.goto("/admin/webhooks");
  const main = page.locator("main");
  const error = main.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet" });
  await expect(error).toBeVisible();
  await expect(main.getByText(w.webhook.name)).toHaveCount(0);

  hooks.heal();
  await retry(error).click();
  await expect(main.getByText(w.webhook.name)).toBeVisible();

  await main.getByRole("button", { name: /Details|Protokoll|aufklappen|anzeigen/i }).first().click();
  const logError = main.getByTestId("deliveries-error");
  await expect(logError).toBeVisible();
  await expect(main.getByText("Noch keine Zustellungen.")).toHaveCount(0);

  log.heal();
  await retry(logError).click();
  await expect(logError).toHaveCount(0);
  await expect(main.getByText("Noch keine Zustellungen.")).toBeVisible();
});

test("a notice does not stay over the buttons of the next dialog (V2A-503)", async ({ page, context }) => {
  const w = await world("hinweis");
  await loginAs(context, w.owner.email, w.owner.password);
  await page.route("**/api/admin/tables/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })
      : route.continue(),
  );

  await page.goto("/admin/tables");
  await showView(page, "Liste");
  await page.getByRole("button", { name: /^Status: Frei/ }).first().click();
  await page.getByRole("menuitem", { name: "Gesperrt" }).click();
  const closeNotice = page.getByRole("button", { name: "Hinweis schließen" });
  await expect(closeNotice).toBeVisible();

  await page.getByRole("button", { name: "Neuer Tisch" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(closeNotice).toHaveCount(0);
});

test("the first-steps guide asks for an Impressum before the switch and for Datenschutz without blocking it (S2GP-1, M-015)", async ({ page, context }) => {
  const org = await createOrganisation("Wirtshaus Neu GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id, status: "setup", bookingPageActive: false });
  await loginAs(context, home.owner.email, home.owner.password);

  await page.goto("/admin/dashboard");
  const guide = page.getByTestId("setup-guide");
  const hint = guide.getByTestId("setup-guide-legal");
  // M-015: the Impressum is a step of its own, the one to do next.
  await expect(guide.locator('[data-step="imprint"]')).toHaveAttribute("data-done", "false");
  await expect(guide.getByRole("link", { name: "Impressum eintragen" })).toHaveAttribute(
    "href",
    "/admin/booking-page?tab=legal&field=empty",
  );
  await expect(guide.getByRole("button", { name: "Buchungsseite einschalten" })).toHaveCount(0);

  // It leads to the first field that is empty: the legal form, then the name.
  await guide.getByRole("link", { name: "Impressum eintragen" }).click();
  await expect(page.getByLabel("Rechtsform")).toBeFocused();
  await expect(page.getByTestId("legal-status")).toContainText("braucht ein Impressum");
  await db
    .update(schema.restaurants)
    .set({ impressum: { legalForm: "einzelunternehmen" } })
    .where(eq(schema.restaurants.id, home.restaurant.id));
  await page.goto("/admin/booking-page?tab=legal&field=empty");
  await expect(page.getByLabel("Vor- und Nachname")).toBeFocused();
  await page.goto("/admin/dashboard");

  // The Impressum link entered: the step is done, the sentence names the other link.
  await db
    .update(schema.restaurants)
    .set({ impressumUrl: "https://wirtshaus.example/impressum" })
    .where(eq(schema.restaurants.id, home.restaurant.id));
  await page.reload();
  await expect(hint).toContainText("fehlt noch der Link zu Ihrer Datenschutzerklärung");

  // Going live works without the links, and the confirmation asks once more.
  await guide.getByRole("button", { name: "Buchungsseite einschalten" }).click();
  const done = page.getByTestId("setup-guide-done");
  await expect(done).toContainText("Die Buchungsseite ist eingeschaltet");
  await expect(done).toContainText("Datenschutzerklärung");
  const [row] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, home.restaurant.id));
  expect(row.status).toBe("active");
  expect(row.bookingPageActive).toBe(true);
});
