// AO-33 and S3CI-04, owner's answer of 2026-10-12: on a touch screen every
// control is at least 44 px high and every field has 16 px text (below that
// iOS zooms into the page); with a mouse the controls stay compact.
//
// s3-design.spec.ts covers the shared Input, Select and Button. This file
// covers the pages that draw controls of their own: the activity log (admin
// and platform), the guest search, the loyalty forms, the settings tabs and
// their switches and row buttons, the booking page editor, the floor plan's
// area buttons, team and roles, and the platform pages with their menu.
//
// The "phone" and "tablet" projects emulate touch (pointer: coarse),
// "desktop" has a mouse.
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant, createPlatformAdmin } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { expect, loginAs, test, type Page } from "./fixtures";

type Control = { n: string; h: number; fs: number };

/** Every visible control under 44 px and every field with text under 16 px. */
async function tooSmall(page: Page): Promise<string[]> {
  await page.waitForLoadState("networkidle").catch(() => {});
  const found = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!(r.width > 0 && r.height > 0) || s.visibility === "hidden" || s.display === "none") return false;
      if (r.right <= 0 || r.left >= innerWidth) return false;
      return !el.closest("[hidden], [aria-hidden='true'], [inert]");
    };
    const name = (el: Element) =>
      (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.textContent || el.getAttribute("type") || el.tagName)
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40);
    const box = (el: Element) => ({
      n: `${el.tagName.toLowerCase()} ${name(el)}`,
      h: el.getBoundingClientRect().height,
      fs: parseFloat(getComputedStyle(el).fontSize),
    });
    const fields = [
      ...document.querySelectorAll(
        "input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=color]):not([type=file]):not([type=range]), select, textarea",
      ),
    ]
      .filter(visible)
      .map(box);
    const controls = [...document.querySelectorAll("button, [role=button], [role=switch], [role=tab], nav a")]
      .filter(visible)
      .map(box);
    return { fields, controls };
  });
  return [
    ...found.fields.filter((f: Control) => f.h < 43.5 || f.fs < 16).map((f: Control) => `${f.n}: ${Math.round(f.h)} px, ${f.fs} px text`),
    ...found.controls.filter((c: Control) => c.h < 43.5).map((c: Control) => `${c.n}: ${Math.round(c.h)} px`),
  ];
}

async function height(page: Page, selector: string): Promise<{ h: number; fs: number }> {
  return page.locator(selector).first().evaluate((el) => ({
    h: el.getBoundingClientRect().height,
    fs: parseFloat(getComputedStyle(el).fontSize),
  }));
}

async function ownerWithAreas() {
  const org = await createOrganisation("Wirtshaus Finger GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id, name: "Wirtshaus Finger" });
  const [inside, terrace] = await db
    .insert(schema.areas)
    .values([
      { restaurantId: home.restaurant.id, name: "Gaststube" },
      { restaurantId: home.restaurant.id, name: "Terrasse" },
    ])
    .returning();
  await db.insert(schema.tables).values([
    { restaurantId: home.restaurant.id, name: "G1", areaId: inside.id, minCapacity: 1, maxCapacity: 4 },
    { restaurantId: home.restaurant.id, name: "T9", areaId: terrace.id, minCapacity: 1, maxCapacity: 4 },
  ]);
  return home;
}

test("the admin pages' own controls are finger-sized on touch and compact with a mouse (AO-33)", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const touch = testInfo.project.name !== "desktop";
  const home = await ownerWithAreas();
  await loginAs(context, home.owner.email, home.owner.password);

  const views: [string, string[]][] = [
    ["/admin/activity", []],
    ["/admin/guests", []],
    ["/admin/loyalty", ["Programm", "Ausgeben"]],
    ["/admin/settings", ["Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Mein Konto"]],
    ["/admin/booking-page", ["Design & Layout", "Formularfelder", "Widgets"]],
    ["/admin/tables", []],
    ["/admin/settings/tables", []],
    ["/admin/settings/team", []],
    ["/admin/settings/roles", []],
  ];
  if (touch) {
    const problems: string[] = [];
    for (const [path, tabs] of views) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`${path}: ${small}`);
      for (const tab of tabs) {
        // The page's own tabs (a tab list or the section list), not a
        // header button of the same name such as "Benachrichtigungen".
        const own = page.locator("nav, [role=tablist]");
        await own.getByRole("tab", { name: tab, exact: true }).or(own.getByRole("button", { name: tab, exact: true })).first().click();
        for (const small of await tooSmall(page)) problems.push(`${path} [${tab}]: ${small}`);
      }
    }
    expect(problems).toEqual([]);
    return;
  }

  // With a mouse the sizes these pages had before stay.
  await page.goto("/admin/activity");
  const search = await height(page, "input[type=search], input[placeholder='Im Protokoll suchen']");
  expect(search.h).toBeLessThan(40);
  expect(search.fs).toBe(14);
  await page.goto("/admin/settings");
  const tab = await height(page, "nav[aria-label='Bereiche der Einstellungen'] button");
  expect(tab.h).toBeLessThan(40);
  await page.goto("/admin/booking-page");
  const online = await height(page, "[role=switch][aria-label='Online-Buchung']");
  expect(online.h).toBe(24);
  await page.goto("/admin/tables");
  const chip = await page.getByRole("button", { name: "Gaststube", exact: true }).first().evaluate((el) => el.getBoundingClientRect().height);
  expect(chip).toBeLessThan(40);
});

test("the platform pages and their menu are finger-sized on touch and compact with a mouse (S3CI-04)", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const touch = testInfo.project.name !== "desktop";
  const admin = await createPlatformAdmin();
  await loginAs(context, admin.email, admin.password);

  const paths = ["/platform/overview", "/platform/organisations", "/platform/restaurants", "/platform/users", "/platform/billing", "/platform/activity", "/platform/documentation"];
  if (touch) {
    const problems: string[] = [];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`${path}: ${small}`);
    }
    // The menu of a phone, with its close and sign-out buttons.
    const menu = page.getByRole("button", { name: "Menü öffnen" });
    if (await menu.isVisible()) {
      await menu.click();
      await expect(page.getByRole("button", { name: "Menü schließen" })).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`menu: ${small}`);
    }
    expect(problems).toEqual([]);
    return;
  }

  await page.goto("/platform/billing");
  const select = await height(page, "main select");
  expect(select.h).toBeLessThan(40);
  expect(select.fs).toBe(14);
  await page.goto("/platform/organisations");
  const search = await height(page, "main input[type=search], main input[placeholder^='Name']");
  expect(search.fs).toBe(14);
});
