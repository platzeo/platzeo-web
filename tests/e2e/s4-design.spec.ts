// G-32 (owner, 2026-10-14): on the booking page a long welcome text is cut
// after a few lines, and a real button ("mehr", in English "more") shows the
// rest. A short text shows whole with no button. The button works by
// keyboard and says with aria-expanded whether the rest is shown; on a touch
// screen it is at least 44 px high and wide with 16 px text.
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, test, type Page } from "./fixtures";

const LONG_WELCOME =
  "Herzlich willkommen im Gasthaus am Markt! Wir freuen uns sehr, dass Sie bei uns einen Tisch reservieren möchten. Bitte beachten Sie, dass wir Tische für mehr als acht Personen nur auf Anfrage vergeben und dass unsere Terrasse nur bei gutem Wetter geöffnet ist. Hunde sind herzlich willkommen.";

/** Whether the paragraph shows less than its whole text. */
async function isCut(page: Page, start: RegExp): Promise<boolean> {
  return page.getByText(start).evaluate((p) => p.scrollHeight > p.clientHeight + 1);
}

for (const heroStyle of ["gradient", "fullwidth", "compact"] as const) {
  test(`a long welcome text in the ${heroStyle} hero is cut, and "mehr" shows the rest by keyboard (G-32)`, async ({ page }, testInfo) => {
    const touch = testInfo.project.name !== "desktop";
    const { restaurant } = await createBookableRestaurant({
      name: "Gasthaus am Markt",
      heroStyle,
      welcomeText: LONG_WELCOME,
    });

    for (const width of touch ? [320, 390] : [1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(tenantUrl(restaurant.slug, "/"));
      const more = page.getByRole("button", { name: "mehr", exact: true });
      await expect(more).toBeVisible();
      await expect(more).toHaveAttribute("aria-expanded", "false");
      expect(await isCut(page, /^Herzlich willkommen/), `cut at ${width}`).toBe(true);
      // The whole text is in the document for a screen reader, cut or not.
      await expect(page.getByText(/^Herzlich willkommen/)).toHaveText(LONG_WELCOME);
      if (touch) {
        // Owner's rule for touch screens: at least 44 px high and wide, 16 px text.
        const box = (await more.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(43.5);
        expect(box.width).toBeGreaterThanOrEqual(43.5);
        expect(await more.evaluate((b) => parseFloat(getComputedStyle(b).fontSize)), `text size at ${width}`).toBeGreaterThanOrEqual(16);
      }

      await more.focus();
      await page.keyboard.press("Enter");
      const less = page.getByRole("button", { name: "weniger", exact: true });
      await expect(less).toHaveAttribute("aria-expanded", "true");
      await expect(less).toBeFocused();
      expect(await isCut(page, /^Herzlich willkommen/), `whole after "mehr" at ${width}`).toBe(false);

      await page.keyboard.press("Space");
      await expect(more).toHaveAttribute("aria-expanded", "false");
      expect(await isCut(page, /^Herzlich willkommen/)).toBe(true);
    }
  });
}

test("a short welcome text shows whole with no button, and an English page says \"more\" (G-32)", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({
    name: "Gasthaus Kurz",
    welcomeText: "Schön, dass Sie da sind.",
  });
  await page.goto(tenantUrl(restaurant.slug, "/"));
  await expect(page.getByText("Schön, dass Sie da sind.")).toBeVisible();
  expect(await isCut(page, /^Schön, dass Sie da sind/)).toBe(false);
  await expect(page.getByRole("button", { name: /^(mehr|weniger)$/ })).toHaveCount(0);

  await db
    .update(schema.restaurants)
    .set({ bookingLanguage: "en", welcomeText: LONG_WELCOME })
    .where(eq(schema.restaurants.id, restaurant.id));
  await page.goto(tenantUrl(restaurant.slug, "/"));
  const more = page.getByRole("button", { name: "more", exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(page.getByRole("button", { name: "less", exact: true })).toHaveAttribute("aria-expanded", "true");
});
