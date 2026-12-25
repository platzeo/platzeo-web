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

test("a click or tap on a table of the live plan opens its details", { tag: "@tablet" }, async ({ page, context }, testInfo) => {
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

test("a drag that starts on a table moves the live plan and opens nothing", { tag: "@tablet" }, async ({ page, context }, testInfo) => {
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

/**
 * A plan as large as a real one (walls 92 units apart), so that at fit zoom
 * the tables are drawn far under 44 px on a tablet and a phone: two
 * two-seaters side by side, one table turned by 90° and a small round one.
 */
async function restaurantWithSmallTables(): Promise<OwnedRestaurant> {
  const home = await createOwnedRestaurant();
  const at: Record<string, Partial<typeof schema.tables.$inferInsert>> = {
    T1: { posX: 8, posY: 10, size: "sm" },
    T2: { posX: 19, posY: 10, size: "sm" },
    T3: { posX: 60, posY: 40, size: "md", rotation: 90 },
  };
  for (const t of home.tables) {
    await db.update(schema.tables).set(at[t.name]).where(eq(schema.tables.id, t.id));
  }
  const [round] = await db
    .insert(schema.tables)
    .values({
      restaurantId: home.restaurant.id,
      name: "W1",
      minCapacity: 1,
      maxCapacity: 2,
      sortOrder: 4,
      shape: "round",
      size: "sm",
      posX: 30,
      posY: 70,
    })
    .returning();
  await db
    .update(schema.restaurants)
    .set({
      floorPlanElements: [
        {
          id: "00000000-0000-4000-8000-000000000002",
          type: "wall",
          points: [{ x: 4, y: 4 }, { x: 96, y: 4 }, { x: 96, y: 96 }, { x: 4, y: 96 }, { x: 4, y: 4 }],
        },
      ],
    })
    .where(eq(schema.restaurants.id, home.restaurant.id));
  return { ...home, tables: [...home.tables, round] };
}

test("on a touch screen every table of the live plan is a finger-sized target (AO-30)", { tag: ["@tablet", "@no-desktop"] }, async ({ page, context }) => {
  test.slow();
  const home = await restaurantWithSmallTables();
  await loginAs(context, home.owner.email, home.owner.password);

  const details = (name: string) =>
    page.getByRole("dialog").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const boxOf = async (name: string) => {
    const token = page.locator(`[data-table-id="${home.tables.find((t) => t.name === name)!.id}"]`);
    await expect(token).toBeVisible();
    await token.scrollIntoViewIfNeeded();
    return (await token.boundingBox())!;
  };
  /** Tap `dx`, `dy` away from the middle of a table. */
  const tapNear = async (name: string, dx: number, dy: number) => {
    const box = await boxOf(name);
    await page.touchscreen.tap(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
  };
  const expectOpened = async (name: string, where: string) => {
    await expect(details(name), `${where} opens ${name}`).toBeInViewport();
    await details(name).getByRole("button", { name: "Schließen" }).click();
    await expect(details(name)).not.toBeInViewport();
  };

  // Both orientations. On a phone the tables themselves are that large, see below.
  for (const screen of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(screen);
    await page.goto("/admin/tables");
    const at = `${screen.width} px`;

    // Sides of each table that face no close neighbour (T1 and T2 share the
    // room between them, which is checked below).
    const open: Record<string, [number, number][]> = {
      T1: [[-1, 0], [0, -1], [0, 1]],
      T2: [[1, 0], [0, -1], [0, 1]],
      T3: [[-1, 0], [1, 0], [0, -1], [0, 1]],
      W1: [[-1, 0], [1, 0], [0, -1], [0, 1]],
    };
    for (const [name, sides] of Object.entries(open)) {
      const box = await boxOf(name);
      // What this test is about: the table is drawn smaller than a finger.
      expect(Math.min(box.width, box.height), `${name} at ${at}`).toBeLessThan(44);
      for (const [sx, sy] of sides) {
        // 3 px inside the edge of a 44 px target around the table's middle
        // (of the table itself where it is longer than that).
        const dx = sx * (Math.max(box.width / 2, 22) - 3);
        const dy = sy * (Math.max(box.height / 2, 22) - 3);
        await tapNear(name, dx, dy);
        await expectOpened(name, `a tap ${Math.round(dx)},${Math.round(dy)} px from the middle of ${name} at ${at}`);
      }
    }

    // Between the two neighbours the nearer table gets the tap.
    const t1 = await boxOf("T1");
    const t2 = await boxOf("T2");
    const gap = t2.x - (t1.x + t1.width);
    expect(gap, `room between T1 and T2 at ${at}`).toBeGreaterThan(8);
    await tapNear("T1", t1.width / 2 + gap / 2 - 3, 0);
    await expectOpened("T1", `a tap 3 px left of the middle between T1 and T2 at ${at}`);
    await tapNear("T1", t1.width / 2 + gap / 2 + 3, 0);
    await expectOpened("T2", `a tap 3 px right of the middle between T1 and T2 at ${at}`);

    // Far from every table a tap opens nothing.
    const w1 = await boxOf("W1");
    await page.touchscreen.tap(w1.x + w1.width / 2 + 60, w1.y + w1.height / 2 - 60);
    await page.waitForTimeout(400);
    for (const name of Object.keys(open)) {
      await expect(details(name), `a tap far from every table at ${at}`).not.toBeInViewport();
    }
  }
});

test("on a phone the tables are as large as a thumb, and two fingers move only the plan", { tag: ["@phone", "@no-desktop"] }, async ({ page, context }) => {
  const home = await restaurantWithSmallTables();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");
  const canvas = page.locator("[data-fp-viewport]");
  const t1 = page.locator(`[data-table-id="${home.tables.find((t) => t.name === "T1")!.id}"]`);
  const shorterSide = async () => {
    const box = (await t1.boundingBox())!;
    return Math.min(box.width, box.height);
  };
  await expect.poll(shorterSide).toBeGreaterThanOrEqual(43.5);

  // Everything around the plan stays where it is while two fingers spread on it.
  const around = () =>
    canvas.evaluate((el) => {
      const at = [window.scrollX, window.scrollY, window.visualViewport!.scale];
      for (let p = el.parentElement; p; p = p.parentElement) at.push(p.scrollTop, p.scrollLeft);
      return at;
    });
  const before = await around();
  const size = await shorterSide();
  const box = (await canvas.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const fingers = (apart: number, down: number) => [
    { id: 0, x: mid.x, y: mid.y - apart + down },
    { id: 1, x: mid.x, y: mid.y + apart + down },
  ];
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(40, 0) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(40 + i * 8, i * 6) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(shorterSide).toBeGreaterThan(size * 1.5);
  expect(await around()).toEqual(before);

  // The whole plan is one tap away.
  await page.getByRole("button", { name: "An Inhalt anpassen" }).click();
  await expect.poll(shorterSide).toBeLessThan(size);
});

test("a long name stays inside its table at every zoom", { tag: "@phone" }, async ({ page, context }) => {
  const home = await restaurantWithSmallTables();
  const names: Record<string, string> = { W1: "Stammtisch", T1: "Fensterplatz", T2: "Runde Ecke am Kamin", T3: "Gartenzimmer" };
  for (const t of home.tables) await db.update(schema.tables).set({ name: names[t.name] }).where(eq(schema.tables.id, t.id));
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/tables");
  await expect(page.locator("[data-table-id]")).toHaveCount(4);

  /** How far the letters reach over the edge of their table, in pixels. */
  const over = () =>
    page.locator("[data-table-id]").evaluateAll((tables) =>
      tables.flatMap((table) => {
        const name = table.querySelector<HTMLElement>("[data-token-name]")!;
        const t = table.getBoundingClientRect();
        const round = getComputedStyle(table.querySelector<HTMLElement>(":scope > div")!).borderRadius.includes("%") || Math.abs(t.width - t.height) < 0.5;
        return [...name.querySelectorAll("span")].map((line) => {
          const range = document.createRange();
          range.selectNodeContents(line);
          const r = range.getBoundingClientRect();
          const cut = name.getBoundingClientRect();
          const [left, right] = [Math.max(r.left, cut.left), Math.min(r.right, cut.right)];
          if (!round) return Math.max(t.left - left, right - t.right, t.top - r.top, r.bottom - t.bottom);
          const [cx, cy] = [t.left + t.width / 2, t.top + t.height / 2];
          return Math.hypot(Math.max(cx - left, right - cx), Math.max(cy - r.top, r.bottom - cy)) - t.width / 2;
        });
      }),
    );
  const zooms = ["Herauszoomen", "Herauszoomen", "Hineinzoomen", "Hineinzoomen", "Hineinzoomen", "Hineinzoomen", "Hineinzoomen"];
  for (const button of [null, ...zooms]) {
    if (button) await page.getByRole("button", { name: button }).click();
    await page.waitForTimeout(100);
    expect(Math.max(...(await over())), `after ${button ?? "opening"}`).toBeLessThanOrEqual(0.5);
  }
});

test("the table form refuses a name that another table has", async ({ page, context }) => {
  const home = await restaurantWithPlan();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/tables");
  await expect(page.locator("[data-table-id]").first()).toBeVisible();

  await page.locator("header").getByRole("button", { name: "Tisch", exact: true }).click();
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
