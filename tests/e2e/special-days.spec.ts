// The opening hours page: hours for a public holiday, and the hours of one
// weekday given to others.
import { eq } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { holidaysOfYear } from "@/lib/holidays";
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test } from "./fixtures";

test("an owner sets a holiday's hours and copies a weekday", async ({ page, context, issues }) => {
  const home = await createOwnedRestaurant({ city: "80331 München" });
  const today = todayStr();
  const year = Number(today.slice(0, 4));
  const [first, second] = [...holidaysOfYear(year, "BY"), ...holidaysOfYear(year + 1, "BY")].filter((h) => h.date >= today);
  const stored = () =>
    db.select().from(schema.restaurantClosures).where(eq(schema.restaurantClosures.restaurantId, home.restaurant.id));

  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings?tab=hours");
  await expect(page.getByLabel("Feiertage in")).toHaveValue("BY");

  const lines = page.getByTestId("special-days").getByRole("listitem");
  await lines.nth(0).getByRole("combobox").selectOption("Geschlossen");
  await expect.poll(async () => (await stored()).map((r) => [r.startDate, r.hours])).toEqual([[first.date, null]]);

  await lines.nth(1).getByRole("combobox").selectOption("Eigene Zeiten");
  await lines.nth(1).getByLabel("Von").fill("12:00");
  await lines.nth(1).getByLabel("Bis", { exact: true }).fill("15:00");
  await lines.nth(1).getByRole("button", { name: "Speichern" }).click();
  await expect(lines.nth(1)).toContainText("12:00–15:00");
  const own = (await stored()).find((r) => r.startDate === second.date);
  expect(own?.hours).toMatchObject([{ startTime: "12:00", endTime: "15:00" }]);

  await lines.nth(0).getByRole("combobox").selectOption("Wie immer");
  await expect.poll(async () => (await stored()).length).toBe(1);

  await page.getByLabel("Von", { exact: true }).first().fill("17:00");
  await page.getByRole("button", { name: "Zeiten von Montag auf andere Tage übertragen" }).click();
  const targets = page.getByRole("group", { name: "Tage, die diese Zeiten bekommen" });
  await targets.getByRole("button", { name: "Dienstag" }).click();
  await targets.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Speichern" }).first().click();
  await expect
    .poll(async () => {
      const rows = await db.select().from(schema.shifts).where(eq(schema.shifts.restaurantId, home.restaurant.id));
      return rows.sort((a, b) => a.dayOfWeek - b.dayOfWeek).slice(0, 3).map((r) => r.startTime.slice(0, 5));
    })
    .toEqual(["17:00", "17:00", "11:00"]);
  expect(issues.all()).toEqual([]);
});
