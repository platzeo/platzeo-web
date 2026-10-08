/**
 * The floor plan by mouse and by finger (AO-06, AO-31).
 *
 *  - On the live plan (/admin/tables) a click, or a tap on tablet and phone,
 *    opens the details of the table. It used to need a right click. A drag
 *    that starts on a table moves the view and opens nothing.
 *  - In the editor a second table with a name that exists is refused, and
 *    the form says so.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test, type Page } from "./fixtures";

/** A restaurant whose three tables stand on the plan, inside four walls. */
async function restaurantWithPlan(): Promise<OwnedRestaurant> {
  const home = await createOwnedRestaurant();
  const at: Record<string, [number, number]> = { T1: [10, 10], T2: [30, 10], T3: [10, 30] };
  for (const t of home.tables) {
    const [posX, posY] = at[t.name];
    await db.update(schema.tables).set({ posX, posY }).where(eq(schema.tables.id, t.id));
  }
  await db
    .update(schema.restaurants)
    .set({
      floorPlanElements: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          type: "wall",
          points: [{ x: 4, y: 4 }, { x: 50, y: 4 }, { x: 50, y: 44 }, { x: 4, y: 44 }, { x: 4, y: 4 }],
        },
      ],
    })
    .where(eq(schema.restaurants.id, home.restaurant.id));
  return home;
}

async function centreOf(page: Page, tableId: string) {
  const token = page.locator(`[data-table-id="${tableId}"]`);
  await expect(token).toBeVisible();
  await token.scrollIntoViewIfNeeded();
  const box = (await token.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The transform of the plan's world layer: changes when the view moves. */
const viewOf = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector("[data-fp-viewport]")!;
    const world = [...root.querySelectorAll<HTMLElement>("*")].find((el) => /scale\(/.test(el.style.transform));
    return world?.style.transform ?? "";
  });

test("a click or tap on a table of the live plan opens its details", async ({ page, context }, testInfo) => {
  const touch = testInfo.project.name !== "desktop";
  const home = await restaurantWithPlan();
  const t2 = home.tables.find((t) => t.name === "T2")!;
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");

  const details = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "T2", exact: true }) });
  const p = await centreOf(page, t2.id);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);

  await expect(details).toBeInViewport();
  await expect(details.getByText("2–4 Personen")).toBeVisible();
  // Still there a moment later: the late click a browser sends after a tap
  // must not land on the panel's backdrop and close it again.
  await page.waitForTimeout(600);
  await expect(details).toBeInViewport();

  await details.getByRole("button", { name: "Schließen" }).click();
  await expect(details).not.toBeInViewport();
});

test("a drag that starts on a table moves the live plan and opens nothing", async ({ page, context }, testInfo) => {
  const touch = testInfo.project.name !== "desktop";
  const home = await restaurantWithPlan();
  const t1 = home.tables.find((t) => t.name === "T1")!;
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");

  const p = await centreOf(page, t1.id);
  const before = await viewOf(page);
  if (touch) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: p.x + i * 6, y: p.y + i * 4 }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 48, p.y + 32, { steps: 8 });
    await page.mouse.up();
  }

  await expect.poll(() => viewOf(page)).not.toBe(before);
  await page.waitForTimeout(400);
  await expect(page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "T1", exact: true }) })).not.toBeInViewport();
});

test("the table form refuses a name that another table has", async ({ page, context }) => {
  const home = await restaurantWithPlan();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/tables");
  await expect(page.locator("[data-table-id]").first()).toBeVisible();

  await page.locator("header").getByRole("button", { name: /Tisch/ }).click();
  const form = page.getByRole("dialog").filter({ hasText: "Neuer Tisch" });
  await form.getByLabel("Name").fill("t1");
  await form.getByRole("button", { name: "Erstellen" }).click();

  await expect(form.getByRole("alert").filter({ hasText: "Es gibt bereits einen Tisch mit dem Namen „t1“" })).toBeVisible();
  const rows = await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, home.restaurant.id));
  expect(rows.map((t) => t.name).sort()).toEqual(["T1", "T2", "T3"]);

  // A free name goes through with the same click.
  await form.getByLabel("Name").fill("T4");
  await form.getByRole("button", { name: "Erstellen" }).click();
  await expect(form).toHaveCount(0);
  await expect
    .poll(async () => (await db.select().from(schema.tables).where(eq(schema.tables.restaurantId, home.restaurant.id))).length)
    .toBe(4);
});
