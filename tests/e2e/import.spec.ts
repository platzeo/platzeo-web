/**
 * Moving to platzeo in the browser: a file through all steps of the import
 * and back again. What is stored is checked in tests/api/import.api.test.ts.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { addDaysStr, todayStr } from "@/lib/dates";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";

test("a file goes through columns, check and import, and can be undone", async ({ page, context }) => {
  const org = await createOrganisation("Umzug GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  const day = addDaysStr(todayStr(), 4);
  const csv = [
    "day,time,number,name,email,phone,comment",
    `${day},19:00,2,Anna Schmidt,${uniqueEmail("anna")},0171 1234567,Hund`,
    `${day},19:30,4,Paul Weber,falsch,,`,
  ].join("\n");

  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings?tab=import");
  await page.getByLabel("Datei", { exact: true }).setInputFiles({ name: "resmio.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.getByText("2 Zeilen, Format von resmio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reservierungen" })).toHaveAttribute("aria-pressed", "true");
  // Without the size there is nothing to import; the answer says which column.
  await page.getByLabel(/^number/).selectOption({ label: "Nicht übernehmen" });
  await page.getByRole("button", { name: "Prüfen" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Personen" })).toBeVisible();
  await page.getByLabel(/^number/).selectOption({ label: "Personen" });
  await page.getByRole("button", { name: "Prüfen" }).click();

  await expect(page.getByText("Zeilen mit Fehlern (1)")).toBeVisible();
  await expect(page.getByText("Die E-Mail-Adresse ist ungültig.")).toBeVisible();
  await page.getByRole("button", { name: "Importieren" }).click();

  await expect(page.getByRole("heading", { name: "Import abgeschlossen" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Zeilen mit Fehlern" }).click();
  expect((await download).suggestedFilename()).toBe("Nicht-importiert.csv");
  expect(await db.$count(schema.reservations, eq(schema.reservations.restaurantId, home.restaurant.id))).toBe(1);

  await page.getByRole("button", { name: /^Rückgängig machen/ }).click();
  await page.getByRole("button", { name: "Import rückgängig machen" }).click();
  await expect(page.getByRole("heading", { name: "Import rückgängig gemacht" })).toBeVisible();
  expect(await db.$count(schema.reservations, eq(schema.reservations.restaurantId, home.restaurant.id))).toBe(0);
});

test("the check asks for the order of day and month, and a long list keeps its button on a phone @phone @no-desktop", async ({ page, context }) => {
  const org = await createOrganisation("Umzug GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  const year = Number(todayStr().slice(0, 4)) + 1;
  const long = "Maximilian-Alexander Freiherr von und zu Hohenlohe-Waldenburg-Schillingsfürst";
  const csv = [
    "Datum;Uhrzeit;Personen;Name;E-Mail",
    `03/04/${year};19:00;2;Anna Schmidt;`,
    ...Array.from({ length: 1200 }, (_, i) => `05/06/${year};19:00;2;${long} ${i};keine-adresse`),
  ].join("\n");

  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings?tab=import");
  await page.getByLabel("Datei", { exact: true }).setInputFiles({ name: "liste.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Prüfen" }).click();

  const dayFirst = page.getByRole("button", { name: `3. April ${year}` });
  await expect(dayFirst).toHaveAttribute("aria-pressed", "true");
  // Nobody scrolls up for a question they do not see.
  await expect(dayFirst).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Zeilen mit Fehlern (1.200)")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const button = await page.getByRole("button", { name: "Herunterladen" }).boundingBox();
  expect(button!.x + button!.width).toBeLessThanOrEqual(390);

  await page.getByRole("button", { name: `4. März ${year}` }).click();
  await expect(page.getByRole("button", { name: `4. März ${year}` })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Importieren" }).click();
  await expect(page.getByRole("heading", { name: "Import abgeschlossen" })).toBeVisible();
  const [stored] = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
  expect(stored.date).toBe(`${year}-03-04`);
});
