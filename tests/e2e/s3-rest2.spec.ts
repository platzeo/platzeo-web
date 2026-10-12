/**
 * Session 3, fixer "rest2":
 *  - S3CE-02: the status menu of a table card opens with Enter and Space;
 *    the card itself still opens the table's panel with Enter;
 *  - S3CE-03: the admin sidebar leaves out another restaurant's logo stored
 *    in the row;
 *  - S3CE-04: the till says "8 von 10 Mühlrädern";
 *  - S3CF-02: the embed opened with a past day asks no slots for it.
 */
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test } from "./fixtures";

test("Enter and Space open the status menu of a table card, Enter on the card opens its panel (S3CE-02)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a keyboard");
  const home = await createOwnedRestaurant();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  const button = page.getByRole("button", { name: "Status: Frei. Ändern", exact: true }).first();
  await expect(button).toBeVisible();

  for (const key of ["Enter", " "]) {
    await button.focus();
    await page.keyboard.press(key);
    await expect(button, `${JSON.stringify(key)} opens the menu`).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("dialog"), `${JSON.stringify(key)} does not open the panel`).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button).toBeFocused();
  }

  // The card around the button still opens the table's panel.
  const card = page.locator('div[role="button"]').filter({ has: button }).first();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the admin sidebar leaves out another restaurant's logo stored in the row (S3CE-03)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the sidebar is open at 1440");
  const home = await createOwnedRestaurant();
  const other = await createOwnedRestaurant();
  const foreign = `/uploads/${other.restaurant.id}/logo.webp?v=1`;
  await db.update(schema.restaurants).set({ logoUrl: foreign }).where(eq(schema.restaurants.id, home.restaurant.id));
  await loginAs(context, home.owner.email, home.owner.password);
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/tables");
  const aside = page.locator("aside").first();
  await expect(aside.getByText(home.restaurant.name).first()).toBeVisible({ timeout: 30_000 });
  // The name comes before the restaurant's row: wait until that is loaded too.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);
  await expect(aside.locator(`img[src*="/uploads/${other.restaurant.id}/"]`)).toHaveCount(0);
  expect(asked.filter((u) => u.includes(`/uploads/${other.restaurant.id}/`))).toEqual([]);

  // Its own upload is still shown.
  const own = `/uploads/${home.restaurant.id}/logo.webp?v=2`;
  await db.update(schema.restaurants).set({ logoUrl: own }).where(eq(schema.restaurants.id, home.restaurant.id));
  await page.reload();
  await expect(aside.locator(`img[src*="/uploads/${home.restaurant.id}/logo.webp"]`)).toHaveCount(1, { timeout: 30_000 });
});

test("the till says 8 von 10 Mühlrädern (S3CE-04)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "text only");
  const home = await createOwnedRestaurant();
  const restaurantId = home.restaurant.id;
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Hanne", lastName: "Mühlenkamp", email: `hanne-${Math.random().toString(36).slice(2, 8)}@example.test` })
    .returning();
  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({
      restaurantId,
      slug: Math.random().toString(36).slice(2, 10),
      active: true,
      mode: "stamp",
      stampsRequired: 10,
      rewardTitle: "Ein Kuchen",
      unitNameSingular: "Mühlrad",
      unitNamePlural: "Mühlräder",
    })
    .returning();
  await db.insert(schema.loyaltyCards).values({
    programId: program.id,
    guestId: guest.id,
    cardNumber: `E2E-${Math.random().toString(36).slice(2, 12)}`,
    qrToken: `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`,
    stampCount: 8,
  });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/loyalty");
  await page.getByRole("tab", { name: "Einlösen" }).or(page.getByRole("button", { name: "Einlösen", exact: true })).first().click();
  await page.getByLabel("Kartennummer, QR-Code oder Name").fill("Mühlenkamp");
  const suggestion = page.getByRole("button", { name: /Hanne Mühlenkamp/ });
  await expect(suggestion).toContainText("8 von 10 Mühlrädern", { timeout: 30_000 });
  await suggestion.click();
  await expect(page.getByTestId("loyalty-balance")).toHaveText(/^8 von 10\s+Mühlrädern$/);
});

test("the embed asks no slots for a past day from its address (S3CF-02)", async ({ page, issues }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus von gestern" });
  const past = addDaysStr(todayStr(), -3);
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/slots")) asked.push(r.url());
  });
  await page.goto(tenantUrl(restaurant.slug, `/embed?date=${past}&time=12:00&partySize=2`));
  await expect(page.locator("div.grid.grid-cols-7 > button:not([disabled])").first()).toBeVisible();
  await expect(page.locator('div.grid.grid-cols-7 > button[aria-pressed="true"]')).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(asked.filter((u) => u.includes(past)), "no slots request for the dropped day").toEqual([]);
  expect(issues.all()).toEqual([]);
});
