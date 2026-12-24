// The browser's Back button and a reload inside the booking form and the
// dialogs of the booking page (findings G-26 and AC-218): Back used to
// leave the page and take what the guest had typed along.
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";

// The days of the calendar. `aria-pressed` alone no longer finds them: the
// party sizes and the times carry it too.
const DAY = "div.grid.grid-cols-7 > button";
const CHOSEN_DAY = `${DAY}[aria-pressed="true"]`;

/** First step up to "Weiter": the second free day and 18:00. */
async function chooseDayAndTime(page: Page): Promise<void> {
  const free = page.locator(`${DAY}:not([disabled])`);
  await expect(free.first()).toBeVisible();
  // Today may be over for bookings: the second free day is always open.
  await free.nth(1).click();
  await page.getByRole("button", { name: "18:00", exact: true }).click();
}

test("Back and Forward walk the steps of the booking form, a reload keeps the entries", { tag: "@phone" }, async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Wirtshaus Zurück" });
  const email = uniqueEmail("zurueck");

  // A page before the booking page, so leaving it would be noticed.
  await page.goto(tenantUrl(restaurant.slug, "/verify"));
  await page.goto(tenantUrl(restaurant.slug));
  await chooseDayAndTime(page);
  const chosenDay = await page.locator(CHOSEN_DAY).getAttribute("aria-label");
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Greta");
  await page.getByLabel("Nachname").fill("Gast");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);

  // Back: the first step, on the same page, with the day still chosen.
  await page.goBack();
  await expect(page.getByRole("button", { name: "18:00", exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page.locator(CHOSEN_DAY)).toHaveAttribute("aria-label", chosenDay ?? "");

  // Forward: the second step with what was typed.
  await page.goForward();
  await expect(page.getByLabel("Vorname")).toHaveValue("Greta");
  await expect(page.getByLabel("E-Mail", { exact: true })).toHaveValue(email);

  // Reload on the second step: still there.
  await page.reload();
  await expect(page.getByLabel("Vorname")).toHaveValue("Greta");
  await expect(page.getByLabel("Nachname")).toHaveValue("Gast");
  await expectNoHorizontalOverflow(page);

  // On to the summary and one Back: the contact step again.
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Jetzt reservieren" })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Vorname")).toHaveValue("Greta");

  // Send the booking: Back then leaves the page instead of showing a form
  // that would book a second time.
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/verify$/);
});

test("the sign-up dialog of an event closes with Escape and with Back, and names what the guest signs up for", { tag: "@phone" }, async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Wirtshaus Dialog" });
  const day = addDaysStr(todayStr(), 9);
  await db.insert(schema.events).values([
    {
      restaurantId: restaurant.id,
      title: "Weinabend mit Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz-Lesung",
      slug: "weinabend",
      startsAt: zonedDateTime(day, "19:00"),
      endsAt: zonedDateTime(day, "23:00"),
      published: true,
      signupEnabled: true,
      signupCapacity: 12,
      signupPriceCents: 4990,
    },
    {
      restaurantId: restaurant.id,
      title: "Martinsgans",
      slug: "martinsgans",
      startsAt: zonedDateTime(addDaysStr(day, 1), "18:00"),
      endsAt: zonedDateTime(addDaysStr(day, 1), "22:00"),
      published: true,
      signupEnabled: true,
      signupCapacity: 40,
      signupClosesAt: new Date(Date.now() - 86_400_000),
    },
  ]);

  await page.goto(tenantUrl(restaurant.slug, "/verify"));
  await page.goto(tenantUrl(restaurant.slug));

  // The card: start and end, the price per person, and no free seats next
  // to a sign-up that is closed (AR-08).
  const open = page.locator("article", { hasText: "Weinabend" });
  await expect(open).toContainText("19:00 bis 23:00 Uhr");
  await expect(open).toContainText("49,90 € pro Person");
  await expect(open).toContainText("12 Plätze frei");
  const closed = page.locator("article", { hasText: "Martinsgans" });
  await expect(closed).toContainText("Anmeldeschluss war am");
  await expect(closed).not.toContainText("Plätze frei");
  await expect(closed.getByRole("button")).toHaveCount(0);
  // The long word wraps; the footer ends the page (AC-217, AC-229).
  await expectNoHorizontalOverflow(page);
  // Both edges are read in one step and the check waits for the page to
  // settle: two separate reads compared a footer from before a late layout
  // with a card from after it.
  await expect
    .poll(() =>
      closed.evaluate((card) => {
        const footer = document.querySelector("footer");
        return footer ? footer.getBoundingClientRect().top - card.getBoundingClientRect().bottom : -1;
      }),
    )
    .toBeGreaterThanOrEqual(0);

  // Escape closes and gives the focus back.
  const signUp = open.getByRole("button", { name: "Anmelden", exact: true });
  await signUp.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("49,90 € pro Person, zahlbar vor Ort");
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(signUp).toBeFocused();

  // Back closes, on the same page.
  await signUp.click();
  await dialog.getByLabel("Vorname").fill("Greta");
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");

  // Closing with the button takes the history entry along: one Back leaves.
  await signUp.click();
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/verify$/);
});
