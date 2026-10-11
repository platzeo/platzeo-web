/**
 * Drawing rules of the occupancy view and the floor plan (AO2-08):
 *  - parties without a table at overlapping times are stacked in the
 *    "Ohne Tisch" row, none lies on another;
 *  - in the week and the month, marks of visits close together are stacked
 *    too, where the 8 px each mark needs would make them cover each other;
 *  - the name on a table turned by 90 degrees reads upright;
 *  - a blocked table has a neutral dashed border, not the red one of a party
 *    that has overstayed.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { todayStr } from "@/lib/dates";
import { expect, loginAs, test, type Page } from "./fixtures";

type Booking = { time: string; name: string; durationMinutes: number; table?: number };

async function world(bookings: Booking[]): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Belegung GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  for (const b of bookings) {
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: b.name, lastName: "Test", email: uniqueEmail("belegung") })
      .returning();
    await db.insert(schema.reservations).values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      tableId: b.table === undefined ? null : home.tables[b.table].id,
      date: todayStr(),
      time: b.time,
      partySize: 2,
      durationMinutes: b.durationMinutes,
      status: "confirmed",
      source: "phone",
    });
  }
  return home;
}

async function openOccupancy(page: Page, range: "Tag" | "Woche" | "Monat") {
  await page.goto("/admin/calendar");
  await page.getByRole("tab", { name: "Belegung", exact: true }).click();
  await expect(page.getByText("Belegungsübersicht")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("group", { name: "Zeitraum der Belegung" }).getByRole("button", { name: range, exact: true }).click();
  await expect(page.locator("main .animate-spin")).toHaveCount(0, { timeout: 30_000 });
}

type Box = { x: number; y: number; width: number; height: number };
const cover = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function boxesOf(page: Page, names: RegExp[]): Promise<Box[]> {
  const boxes: Box[] = [];
  for (const name of names) {
    const bar = page.getByRole("button", { name });
    await expect(bar).toBeVisible();
    boxes.push((await bar.boundingBox())!);
  }
  return boxes;
}

test("parties without a table at the same time are stacked in the Ohne Tisch row", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the rule is the same at every width");
  const home = await world([
    { time: "12:30", name: "Erste", durationMinutes: 90 },
    { time: "13:00", name: "Zweite", durationMinutes: 90 },
  ]);
  await loginAs(context, home.owner.email, home.owner.password);
  await openOccupancy(page, "Tag");
  const [first, second] = await boxesOf(page, [/12:30 · Erste/, /13:00 · Zweite/]);
  expect(cover(first, second), "the two bars do not cover each other").toBe(false);
  // Each keeps its time along the row: they still overlap from left to right.
  expect(second.x).toBeLessThan(first.x + first.width);
});

test("marks of visits close together stay apart in the week and the month", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the rule is the same at every width");
  const home = await world([
    { time: "12:00", name: "Mittag", durationMinutes: 30, table: 0 },
    { time: "12:45", name: "Spaet", durationMinutes: 30, table: 0 },
  ]);
  await loginAs(context, home.owner.email, home.owner.password);
  for (const range of ["Woche", "Monat"] as const) {
    await openOccupancy(page, range);
    const [a, b] = await boxesOf(page, [/12:00 · Mittag/, /12:45 · Spaet/]);
    expect(cover(a, b), `${range}: the marks do not cover each other`).toBe(false);
  }
});

test("a turned table reads upright and a blocked one is not drawn like overtime", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the rule is the same at every width");
  const home = await createOwnedRestaurant();
  const [t1, t2] = home.tables;
  await db
    .update(schema.tables)
    .set({ name: "Fenstertisch", posX: 20, posY: 20, size: "lg", rotation: 90 })
    .where(eq(schema.tables.id, t1.id));
  await db.update(schema.tables).set({ posX: 50, posY: 20, status: "maintenance" }).where(eq(schema.tables.id, t2.id));
  await db.update(schema.tables).set({ posX: 50, posY: 50 }).where(eq(schema.tables.id, home.tables[2].id));
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");

  const name = page.locator(`[data-table-id="${t1.id}"] p`, { hasText: "Fenstertisch" });
  await expect(name).toBeVisible({ timeout: 30_000 });
  const box = (await name.boundingBox())!;
  expect(box.width, "the name runs from left to right").toBeGreaterThan(box.height);

  const blocked = page.locator(`[data-table-id="${t2.id}"] > div`).first();
  await expect(blocked).toHaveCSS("border-top-style", "dashed");
});
