import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("a guest finds a free table in a town and lands in the booking form with it", { tag: ["@phone", "@no-desktop"] }, async ({
  page,
  issues,
}, testInfo) => {
  // A second attempt finds the restaurant of the first one in the same town.
  const name = `Trattoria Fontana${" II".repeat(testInfo.retry)}`;
  const { restaurant } = await createBookableRestaurant({
    name,
    address: "Osterstraße 41, 38640 Goslar",
    city: "Goslar",
    heroImageUrl: "/photos/terrace-900.webp",
    cuisines: ["italian"],
    directoryListed: true,
  });
  // Tonight may be over when this runs, tomorrow never is.
  const date = addDaysStr(todayStr(), 1);

  await page.goto("/restaurants");
  await page.getByLabel("Ort, Name oder Küche").fill("Goslar");
  await page.getByLabel("Tag").fill(date);
  await page.getByLabel("Uhrzeit").selectOption("18:30");
  await page.getByLabel("Personen").selectOption("4");
  await page.getByRole("button", { name: "Suchen" }).click();

  await expect(page.getByRole("heading", { name })).toBeVisible();
  // The heading is in the page before the styles are: measured then, the photo has its own width.
  await page.waitForLoadState();
  await expectNoHorizontalOverflow(page);
  // Nobody is recognised here: also what the page loads ahead sets no cookie.
  await page.waitForLoadState("networkidle");
  expect(await page.context().cookies()).toEqual([]);
  await page.getByRole("list", { name: `Freie Zeiten, ${name}`, exact: true }).getByRole("link", { name: "18:30" }).click();

  // The table is chosen already: straight on to the guest's name.
  await page.waitForURL((url) => url.hostname.startsWith(restaurant.slug));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  const email = uniqueEmail("verzeichnis");
  await page.getByLabel("Vorname").fill("Jonas");
  await page.getByLabel("Nachname").fill("Becker");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();

  const stored = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, restaurant.id));
  expect(stored).toMatchObject([{ date, time: "18:30:00", partySize: 4, source: "directory" }]);
  expect(issues.all()).toEqual([]);
});
