/**
 * Session 3, fixer "rest", second round:
 *  - S3CD-01: Escape closes the status menu of a table card;
 *  - S3CD-04: at 1024x768 the floor plan and its legend fit the window;
 *  - S2LP-1: the booking-page editor's preview does not show another
 *    restaurant's hero stored in the row;
 *  - S3CC-1: a taken booking-page address gets the focus at sign-up.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test } from "./fixtures";

test("Escape closes the status menu of a table card and gives the focus back (S3CD-01)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a keyboard");
  const home = await createOwnedRestaurant();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  const button = page.getByRole("button", { name: "Status: Frei. Ändern", exact: true }).first();
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("the floor plan and its legend fit a 1024x768 tablet (S3CD-04)", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the window size is set here");
  const home = await createOwnedRestaurant();
  for (const [i, t] of home.tables.entries()) {
    await db.update(schema.tables).set({ posX: 10 + i * 20, posY: 20 }).where(eq(schema.tables.id, t.id));
  }
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  await loginAs(context, home.owner.email, home.owner.password);
  const page = await context.newPage();
  // The new restaurant has no Impressum, so the admin layout shows a notice
  // above the page once the setup state has loaded (M-015). Under load that
  // came after the plan had measured itself, and the plan ended 50 px below
  // the window (S3RD-01). Held back here until the plan is drawn, so the
  // late notice is what is tested, every time.
  let releaseSetup!: () => void;
  const planDrawn = new Promise<void>((resolve) => (releaseSetup = resolve));
  await page.route("**/api/admin/setup", async (route) => {
    if (route.request().method() === "GET") await planDrawn;
    await route.continue();
  });
  await page.goto("/admin/tables");
  const canvas = page.locator("[data-fp-viewport]");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  releaseSetup();
  await expect(page.getByTestId("imprint-notice")).toBeVisible();
  await page.waitForTimeout(500);
  const box = (await canvas.boundingBox())!;
  expect(box.y + box.height, "the plan ends inside the window").toBeLessThanOrEqual(768);
  const legend = page.getByText("Zeit überzogen");
  expect((await legend.boundingBox())!.y, "the legend is inside the window").toBeLessThan(768);
  // The admin layout scrolls in its content column, not in the document
  // (S3CQ-02): look at every scrolling ancestor of the plan.
  const scroll = await canvas.evaluate((el) => {
    let most = document.scrollingElement!.scrollHeight - window.innerHeight;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const overflow = getComputedStyle(p).overflowY;
      if (overflow === "auto" || overflow === "scroll") most = Math.max(most, p.scrollHeight - p.clientHeight);
    }
    return most;
  });
  expect(scroll, "nothing around the plan scrolls").toBeLessThanOrEqual(1);
  // The editor's zoom strip is not drawn over the live plan (S3CR-01).
  await expect(page.locator("main .font-mono").getByText(/^\d+%$/)).toHaveCount(0);
  await context.close();
});

test("the booking-page preview leaves out another restaurant's hero (S2LP-1)", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the preview is open at 1440");
  const home = await createOwnedRestaurant();
  const other = await createOwnedRestaurant();
  const foreign = `/uploads/${other.restaurant.id}/hero.webp`;
  await db
    .update(schema.restaurants)
    .set({ heroImageUrl: foreign, heroStyle: "full" })
    .where(eq(schema.restaurants.id, home.restaurant.id));
  await loginAs(context, home.owner.email, home.owner.password);
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/booking-page");
  await expect(page.getByRole("heading", { name: "Buchungsseite" }).first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const html = await page.content();
  expect(html).not.toContain(foreign);
  expect(asked.filter((u) => u.includes(foreign))).toEqual([]);
});

test("a taken booking-page address gets the focus at sign-up (S3CC-1)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "focus is the same at every width");
  const taken = await createOwnedRestaurant();
  await page.goto("/signup");
  await page.getByLabel("Vorname").fill("Maria");
  await page.getByLabel("Nachname").fill("Müller");
  await page.getByLabel("E-Mail-Adresse").fill(uniqueEmail("fokus"));
  await page.getByLabel("Passwort").fill("Sicheres-Passwort-2026");
  // The address follows the name and stays folded away.
  await page.getByLabel("Name des Restaurants").fill(taken.restaurant.slug);
  await page.getByRole("button", { name: /Tage-Test starten/ }).click();
  await expect(page.getByText("Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere.")).toBeVisible();
  await expect(page.getByLabel("Adresse Ihrer Buchungsseite")).toBeFocused();
});
