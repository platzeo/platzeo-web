// The owner's answers of 2026-10-12 on sizes and labels:
//
//  - AO-33, AC-231, AR-10: on a touch screen the shared input, select and
//    button and the close buttons of the dialogs are at least 44 px high,
//    fields with 16 px text (below that iOS zooms into the page); with a
//    mouse they stay compact (37 px fields with 14 px text, 32 px buttons).
//  - V2M-A7, G-33: field labels are in sentence case, in the admin and on
//    the guest pages.
//  - G-32: on a phone narrower than 400 px the full-width hero's title and
//    welcome text are one step smaller, so the form starts higher.
//
// The "phone" and "tablet" projects emulate touch (pointer: coarse),
// "desktop" has a mouse.
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import type { Locator } from "@playwright/test";
import { expect, loginAs, test, type Page } from "./fixtures";

type Box = { h: number; w: number; fs: number; tt: string };

async function measure(locator: Locator): Promise<Box> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { h: r.height, w: r.width, fs: parseFloat(cs.fontSize), tt: cs.textTransform };
  });
}

test("admin dialog fields, buttons and the reservation search are finger-sized on touch and compact with a mouse (AO-33 AC-231 AR-10 V2M-A7)", async ({ page, context }, testInfo) => {
  const touch = testInfo.project.name !== "desktop";
  const org = await createOrganisation("Wirtshaus Masse GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  await loginAs(context, home.owner.email, home.owner.password);

  await page.goto("/admin/settings/tables");
  await page.getByRole("button", { name: "Neuer Tisch" }).first().click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Neuer Tisch" });
  await expect(dialog).toBeVisible();

  const name = await measure(dialog.getByLabel("Name", { exact: true }));
  const area = await measure(dialog.locator("select").first());
  const create = await measure(dialog.getByRole("button", { name: "Erstellen" }));
  const cancel = await measure(dialog.getByRole("button", { name: "Abbrechen" }));
  const close = await measure(dialog.getByRole("button", { name: "Schließen" }));
  if (touch) {
    for (const [what, b] of Object.entries({ name, area, create, cancel, close })) {
      expect(b.h, `${what} on a touch screen`).toBeGreaterThanOrEqual(43.5);
    }
    expect(name.fs, "text of the Name field on a touch screen").toBe(16);
    expect(area.fs, "text of the select on a touch screen").toBe(16);
    expect(create.fs, "text of a button on a touch screen").toBe(16);
  } else {
    expect(name.h, "Name field with a mouse").toBeLessThan(40);
    expect(area.h, "select with a mouse").toBeLessThan(40);
    expect(create.h, "button with a mouse").toBeLessThan(40);
    expect(name.fs).toBe(14);
    expect(create.fs).toBe(14);
  }

  // Labels in sentence case: no capitals by CSS, no letter-spacing.
  for (const label of ["Name", "Bereich", "Min. Personen"]) {
    const el = dialog.locator("label", { hasText: label }).first();
    await expect(el).toHaveCSS("text-transform", "none");
    await expect(el).toHaveCSS("letter-spacing", "normal");
  }
  const caps = await dialog.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => el.childElementCount === 0 && el.textContent?.trim() && getComputedStyle(el).textTransform === "uppercase")
      .map((el) => el.textContent!.trim()),
  );
  expect(caps, "text upper-cased by CSS in the dialog").toEqual([]);
  await page.keyboard.press("Escape");

  await page.goto("/admin/reservations");
  const search = await measure(page.getByLabel("Reservierungen durchsuchen"));
  if (touch) expect(search.h, "reservation search on a touch screen").toBeGreaterThanOrEqual(43.5);
  expect(search.fs).toBe(touch ? 16 : 14);
});

test("the guest dialog's close button and fields are finger-sized on touch, and guest labels are not in capitals (AC-231 G-33)", async ({ page }, testInfo) => {
  const touch = testInfo.project.name !== "desktop";
  const { restaurant } = await createBookableRestaurant({ name: "Wirtshaus Finger" });
  const day = addDaysStr(todayStr(), 9);
  await db.insert(schema.events).values({
    restaurantId: restaurant.id,
    title: "Weinabend",
    slug: "weinabend",
    startsAt: zonedDateTime(day, "19:00"),
    endsAt: zonedDateTime(day, "23:00"),
    published: true,
    signupEnabled: true,
    signupCapacity: 12,
  });
  await page.goto(tenantUrl(restaurant.slug, "/"));

  // The booking form's own labels.
  const party = page.getByText("Personen", { exact: true }).first();
  await expect(party).toHaveCSS("text-transform", "none");

  await page.locator("article", { hasText: "Weinabend" }).getByRole("button", { name: "Anmelden", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Weinabend" });
  await expect(dialog).toBeVisible();
  const close = await measure(dialog.getByRole("button", { name: "Schließen" }));
  const first = await measure(dialog.getByLabel("Vorname"));
  if (touch) {
    expect(close.h, "close button on a touch screen").toBeGreaterThanOrEqual(43.5);
    expect(close.w, "close button on a touch screen").toBeGreaterThanOrEqual(43.5);
    expect(first.h, "Vorname on a touch screen").toBeGreaterThanOrEqual(43.5);
    expect(first.fs).toBe(16);
  } else {
    expect(close.h, "close button with a mouse").toBeLessThan(44);
    expect(first.h, "Vorname with a mouse").toBeLessThan(40);
    expect(first.fs).toBe(14);
  }
  await expect(dialog.locator("label", { hasText: "Vorname" })).toHaveCSS("text-transform", "none");
});

// Restaurant texts of the size the owner named: the seed's title of the
// alte-muehle and a welcome text of 288 characters.
const LONG_WELCOME =
  "Herzlich willkommen im S3CB Gasthaus! Wir freuen uns sehr, dass Sie bei uns einen Tisch reservieren möchten. Bitte beachten Sie, dass wir Tische für mehr als acht Personen nur auf Anfrage vergeben und dass unsere Terrasse nur bei gutem Wetter geöffnet ist. Hunde sind herzlich willkommen.";

async function cardTop(page: Page): Promise<number> {
  return page.getByRole("heading", { level: 2 }).first().evaluate((h) => (h.closest(".rounded-xl") ?? h).getBoundingClientRect().top + window.scrollY);
}

test("below 400 px the full-width hero's text is one step smaller and the form starts in the upper half (G-32)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a phone layout");
  const { restaurant } = await createBookableRestaurant({
    name: "Gasthaus Hoehe",
    heroStyle: "fullwidth",
    heroImageUrl: "/photos/booking-mobile.webp",
    pageTitle: "Tisch reservieren in der Alten Mühle",
    welcomeText: "Schön, dass Sie da sind! Reservieren Sie Ihren Tisch in der Gaststube, im Wintergarten oder auf der Mainterrasse.",
  });
  expect(LONG_WELCOME.length).toBe(288);

  // The seed's texts on a 320 x 640 phone.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(tenantUrl(restaurant.slug, "/"));
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveCSS("font-size", "24px");
  await expect(page.getByText(/^Schön, dass Sie da sind!/)).toHaveCSS("font-size", "14px");
  expect(await cardTop(page), "form card at 320 x 640").toBeLessThan(320);

  // 288 characters of welcome text on a 390 x 844 phone.
  await db.update(schema.restaurants).set({ welcomeText: LONG_WELCOME, pageTitle: "Tisch reservieren im S3CB Gasthaus am Markt" }).where(eq(schema.restaurants.id, restaurant.id));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(tenantUrl(restaurant.slug, "/"));
  await expect(title).toHaveCSS("font-size", "24px");
  expect(await cardTop(page), "form card at 390 x 844 with 288 characters").toBeLessThan(422);

  // From 400 px on nothing changed.
  await page.setViewportSize({ width: 400, height: 800 });
  await expect(title).toHaveCSS("font-size", "30px");
  await expect(page.getByText(/^Herzlich willkommen/)).toHaveCSS("font-size", "16px");
});
