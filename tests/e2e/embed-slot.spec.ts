// The embed opened with a slot in its address (WP-S5, S2CF-03): a free time
// on a restaurant's website ("Morgen 18:00", the WordPress plugin's
// availability chips) opens the form with that day, time and party size
// chosen when they are free, and with nothing chosen that is not.
// Also Escape inside a framed form, which the website around it never sees:
// the frame says so (`platzeo:escape`), so an overlay can close.
import { addDaysStr, todayStr } from "@/lib/dates";
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, test } from "./fixtures";

const DAY = "div.grid.grid-cols-7 > button";

test("opens with a free slot chosen and goes on to the guest step", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus mit Termin" });
  const date = addDaysStr(todayStr(), 3);
  await page.goto(tenantUrl(restaurant.slug, `/embed?date=${date}&time=18:00&partySize=4`));

  const day = page.locator(`${DAY}[aria-pressed="true"]`);
  await expect(day).toHaveCount(1);
  await expect(day).toHaveText(String(Number(date.slice(8, 10))));
  await expect(page.getByRole("button", { name: "18:00", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "4", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(page.getByLabel("Vorname")).toBeVisible();
});

test("keeps the day but not a time the restaurant does not offer", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus ohne Mitternacht" });
  const date = addDaysStr(todayStr(), 3);
  await page.goto(tenantUrl(restaurant.slug, `/embed?date=${date}&time=23:30&partySize=2&lang=en`));

  await expect(page.locator(`${DAY}[aria-pressed="true"]`)).toHaveText(String(Number(date.slice(8, 10))));
  await expect(page.getByRole("button", { name: "18:00", exact: true })).toBeVisible();
  await expect(page.locator('button[aria-pressed="true"]', { hasText: ":" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
});

test("chooses nothing on a day that is not bookable or for a party the restaurant does not take", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus mit Grenzen" });
  // Past the booking window of 60 days: the calendar opens on today's month.
  await page.goto(tenantUrl(restaurant.slug, `/embed?date=${addDaysStr(todayStr(), 90)}&time=18:00`));
  await expect(page.locator(`${DAY}:not([disabled])`).first()).toBeVisible();
  await expect(page.locator(`${DAY}[aria-pressed="true"]`)).toHaveCount(0);

  // Twelve guests where six is the most: the day, the nearest party size, no time.
  const date = addDaysStr(todayStr(), 3);
  await page.goto(tenantUrl(restaurant.slug, `/embed?date=${date}&time=18:00&partySize=12`));
  await expect(page.locator(`${DAY}[aria-pressed="true"]`)).toHaveText(String(Number(date.slice(8, 10))));
  await expect(page.getByRole("button", { name: "6", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "18:00", exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("tells the website when Escape is pressed in the frame", async ({ page, partnerSite }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus im Overlay" });
  const url = await partnerSite(
    `<!doctype html><title>Partner</title>
     <script>window.got = []; addEventListener("message", (e) => { if (e.data && e.data.type) window.got.push(e.data.type); });</script>
     <iframe id="embed" src="${tenantUrl(restaurant.slug, "/embed?id=overlay")}" style="width:400px;height:900px;border:0"></iframe>`,
  );
  await page.goto(url);
  const frame = page.frameLocator("#embed");
  const free = frame.locator(`${DAY}:not([disabled])`);
  await expect(free.first()).toBeVisible();
  await free.first().focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => (window as unknown as { got: string[] }).got)).toContain("platzeo:escape");
});
