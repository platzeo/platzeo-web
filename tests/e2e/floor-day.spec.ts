import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { eq } from "drizzle-orm";
import { expect, loginAs, test } from "./fixtures";

// The admin's day screens, session 3 (fixer "floor"): a party still seated
// since yesterday in today's list (S2CK-01), the word before "Frei" in the
// status menu of a table card (S2CK-02), the day header of the calendar on a
// phone (S2CK-03), the time grid that opened at its top on a tablet (AO2-08),
// the status tiles on a short landscape screen (AO2-01) and the days of the
// date picker beside the list (AO2-02).

const today = todayStr();

/** "Liste" sits in the header's menu on a phone. */
async function showList(page: import("@playwright/test").Page) {
  const list = page.getByRole("button", { name: "Liste", exact: true });
  if (await list.isVisible()) return list.click();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitemradio", { name: "Liste" }).click();
}
const yesterday = addDaysStr(today, -1);

async function createHome(): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Wirtshaus Boden GmbH");
  return createOwnedRestaurant({ orgId: org.id });
}

async function addReservation(
  home: OwnedRestaurant,
  values: Partial<typeof schema.reservations.$inferInsert> & { firstName?: string } = {},
) {
  const { firstName = "Greta", ...rest } = values;
  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId: home.restaurant.id,
      firstName,
      lastName: "Gestern",
      email: uniqueEmail(firstName.toLowerCase()),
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
      ...rest,
    })
    .returning();
  return reservation;
}

/** A party that sat down yesterday evening and is still at its table. */
async function seatedSinceYesterday(home: OwnedRestaurant) {
  const party = await addReservation(home, { date: yesterday, time: "22:30", status: "seated" });
  await db.update(schema.tables).set({ status: "occupied" }).where(eq(schema.tables.id, home.tables[0].id));
  return party;
}

test("today's reservation list shows the party still seated since yesterday (S2CK-01)", async ({ page, context }) => {
  const home = await createHome();
  await seatedSinceYesterday(home);
  await addReservation(home, { tableId: home.tables[1].id, time: "12:00", firstName: "Heute" });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");

  const row = page.locator("main ul li button", { hasText: "Greta Gestern" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("von gestern");
  // First, before the day's own rows.
  await expect(page.locator("main ul li button").first()).toContainText("Greta Gestern");
  // The day's count stays the day's.
  await expect(page.getByText("1 Reservierung, dazu 1 Gruppe, die seit einem früheren Tag am Tisch sitzt")).toBeVisible();
  // "Am Tisch" finds it.
  await page.getByRole("button", { name: "Am Tisch", exact: true }).click();
  await expect(row).toBeVisible();
});

test("the status menu of a table card says that Frei completes the visit (S2CK-02)", async ({ page, context }) => {
  const home = await createHome();
  await seatedSinceYesterday(home);
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");
  await showList(page);
  await page.getByRole("button", { name: "Status: Besetzt. Ändern", exact: true }).click();
  const free = page.getByRole("menuitem", { name: /^Frei/ });
  await expect(free).toContainText("Schließt den Besuch von Greta Gestern ab, der gerade am Tisch sitzt.");
  // The hint is inside the screen, also on a phone.
  const box = (await free.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Only "Frei" carries it.
  await expect(page.getByRole("menuitem", { name: /^Gesperrt/ })).not.toContainText("Schließt");
});

test("the day header of the calendar stays in view when the day is wider than a phone (S2CK-03)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the grid scrolls sideways on a phone only");
  const home = await createHome();
  for (const firstName of ["Anna", "Bert", "Carla", "Dora"]) {
    await addReservation(home, { tableId: null, time: "19:00", firstName });
  }
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/calendar");
  await page.getByRole("tab", { name: "Tag", exact: true }).click();
  const summary = page.getByText("4 Reservierungen · 8 Personen");
  await expect(summary).toBeVisible();
  const scroller = page.locator("[role=tabpanel] .overflow-auto").first();
  const outer = (await scroller.boundingBox())!;
  const text = (await summary.boundingBox())!;
  expect(text.x).toBeGreaterThanOrEqual(outer.x);
  expect(text.x + text.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
});

test("the taller time grid on a tablet opens at the day's opening hour (AO2-08)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "tablet", "the grid is taller where a finger points");
  const home = await createHome();
  // Tomorrow opens at 17:00, the other days at 11:00 (the axis starts at 10).
  const tomorrow = new Date(`${addDaysStr(today, 1)}T12:00:00Z`);
  const weekday = (tomorrow.getUTCDay() + 6) % 7;
  await db.delete(schema.shifts).where(eq(schema.shifts.restaurantId, home.restaurant.id));
  await db.insert(schema.shifts).values(
    Array.from({ length: 7 }, (_, dayOfWeek) => ({
      restaurantId: home.restaurant.id,
      dayOfWeek,
      name: "Service",
      startTime: dayOfWeek === weekday ? "17:00" : "11:00",
      endTime: "22:00",
    })),
  );
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/calendar");
  await page.getByRole("tab", { name: "Tag", exact: true }).click();
  await page.getByRole("button", { name: "Nächster Tag" }).click();
  const scroller = page.locator("[role=tabpanel] .overflow-auto").first();
  // 17:00 lies seven hours below 10:00, at 1.6 px a minute: 672 px, or as
  // far as the grid scrolls on a tall screen.
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await expect(page.getByText("17 Uhr", { exact: true })).toBeInViewport();
  await expect(page.getByText("11 Uhr", { exact: true })).not.toBeInViewport();
});

test.describe("a landscape tablet", () => {
  test.use({ viewport: { width: 1180, height: 820 } });

  test("folds the status tiles into one row above the plan (AO2-01)", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "a phone is not a landscape tablet");
    const home = await createHome();
    await loginAs(context, home.owner.email, home.owner.password);
    await page.goto("/admin/tables");
    const tile = page.locator("main > div").first().locator("> div").first();
    await expect(tile).toBeVisible();
    expect((await tile.boundingBox())!.height).toBeLessThan(44);
    // The list keeps the tiles as they were.
    await showList(page);
    expect((await tile.boundingBox())!.height).toBeGreaterThan(50);
  });

  test("gives the days of the date picker 44 px (AO2-02)", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "tablet", "the wider aside is for a finger");
    const home = await createHome();
    await loginAs(context, home.owner.email, home.owner.password);
    await page.goto("/admin/reservations");
    const day = page.locator("aside .grid-cols-7").last().locator("button").first();
    await expect(day).toBeVisible();
    expect((await day.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  });
});
