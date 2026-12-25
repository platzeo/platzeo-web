// The way of a guest without a mouse and without eyes: axe looks at every
// step, in light, dark and pale brand colours, and one booking is made with
// the keyboard alone.
import AxeBuilder from "@axe-core/playwright";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { startFakeConnect } from "../helpers/fake-stripe-connect";
import { createBookableRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, test, type Page } from "./fixtures";
import { payingRestaurant, stripeInBrowser } from "./payment-world";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function problems(page: Page, where: string): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${where}: ${v.id} ${n.target.join(" ")} (${n.failureSummary?.split("\n")[1]?.trim()})`));
}

const freeDay = (page: Page) => page.locator("[data-date]:not([disabled])").first();
const next = (page: Page) => page.getByRole("button", { name: "Weiter", exact: true });

test("axe finds nothing on the way from the booking to the changed visit, whatever the brand colour", async ({ page, context }) => {
  test.setTimeout(180_000);
  const found: string[] = [];
  const look = async (where: string) => found.push(...(await problems(page, where)));

  for (const [primaryColor, themeMode, buttonStyle] of [["#ffd400", "light", "filled"], ["#0a0a14", "dark", "soft"], ["#e63946", "light", "outlined"]]) {
    const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Hören", primaryColor, themeMode, buttonStyle, address: "Marktplatz 4", phone: "+49 5121 5550100", maxPartySize: 4, groupRequestsEnabled: true });
    const email = uniqueEmail("axe");
    await page.goto(tenantUrl(restaurant.slug));
    await page.getByRole("button", { name: "18:00", exact: true }).click();
    await look(`${primaryColor} start`);
    await next(page).click();
    await next(page).click();
    await expect(page.getByLabel("Vorname")).toBeFocused();
    await look(`${primaryColor} errors`);
    await page.getByLabel("Vorname").fill("Greta");
    await page.getByLabel("Nachname").fill("Hört");
    await page.getByLabel("E-Mail", { exact: true }).fill(email);
    await next(page).click();
    await look(`${primaryColor} check`);
    await page.getByRole("button", { name: "Jetzt reservieren" }).click();
    await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeFocused();
    await look(`${primaryColor} done`);
    const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
    await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
    await page.getByRole("button", { name: "Reservierung stornieren" }).click();
    await expect(page.getByRole("heading", { name: "Reservierung wirklich stornieren?" })).toBeFocused();
    await look(`${primaryColor} cancel`);
    await page.getByRole("button", { name: "Nicht stornieren" }).click();
    await page.getByRole("button", { name: "Reservierung ändern" }).click();
    await expect(page.getByRole("heading", { name: "Reservierung ändern" })).toBeFocused();
    await expect(page.getByRole("button", { name: "18:30", exact: true })).toBeVisible();
    await look(`${primaryColor} change`);
    await page.goto(tenantUrl(restaurant.slug));
    await page.getByRole("button", { name: "Mehr als 4 Personen?" }).click();
    await expect(freeDay(page)).toBeVisible();
    await look(`${primaryColor} group`);
  }

  // A full day: the waitlist and its page.
  const { restaurant, tables } = await createBookableRestaurant({ name: "Gasthaus Voll", waitlistEnabled: true });
  const date = addDaysStr(todayStr(), 1);
  const [stranger] = await db.insert(schema.guests).values({ restaurantId: restaurant.id, firstName: "Alle", lastName: "Plätze", email: uniqueEmail("voll"), phone: "" }).returning();
  await db.insert(schema.reservations).values(tables.map((t) => ({ restaurantId: restaurant.id, guestId: stranger.id, tableId: t.id, date, time: "11:00", durationMinutes: 720, partySize: 2, status: "confirmed" as const })));
  await page.goto(tenantUrl(restaurant.slug, `/?date=${date}`));
  const full = page.getByRole("button", { name: /, ausgebucht$/ }).first();
  if (!(await full.isVisible().catch(() => false)) && date.slice(0, 7) !== todayStr().slice(0, 7)) await page.getByRole("button", { name: "Nächster Monat" }).click();
  await full.click();
  await page.getByRole("button", { name: "Auf die Warteliste" }).click();
  await expect(page.getByRole("heading", { name: "Auf die Warteliste" })).toBeFocused();
  await page.getByRole("button", { name: "Eintragen" }).click();
  await expect(page.getByLabel("Frühestens")).toBeFocused();
  await look("waitlist errors");

  // The page where a card is left.
  const stripe = await startFakeConnect(120_000);
  try {
    await stripeInBrowser(context, stripe);
    const paying = await payingRestaurant(stripe, "card", { primaryColor: "#ffd400" });
    // The first answer names the terms, the second one accepts them.
    const booking = { date: addDaysStr(todayStr(), 3), time: "18:00", partySize: 2, firstName: "Greta", lastName: "Zahlt", email: uniqueEmail("axe-pay") };
    const reserve = (more = {}) => request(`/api/booking/${paying.restaurant.slug}/reserve`, { json: { ...booking, ...more } });
    const { guarantee } = (await reserve()).json<{ guarantee: { id: string } }>();
    const booked = await reserve({ guarantee: guarantee.id });
    const url = booked.json<{ payment?: { url?: string } }>().payment?.url;
    if (url) {
      await page.goto(toTestUrl(url));
      await expect(page.locator("[data-testid=payment-fields] input").first()).toBeVisible();
      await look("pay page");
    } else {
      found.push(`pay page: no payment in ${booked.body.slice(0, 200)}`);
    }
  } finally {
    stripe.close();
  }
  expect(found).toEqual([]);
});

test("a guest books with the keyboard alone", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Tasten" });
  await page.goto(tenantUrl(restaurant.slug));
  await expect(page.getByRole("button", { name: "18:00", exact: true })).toBeVisible();
  // The month is one stop of the Tab key, the arrows go through its days.
  await expect(page.locator("[data-date][tabindex='0']")).toHaveCount(1);
  const first = page.locator("[data-date][tabindex='0']");
  const start = await first.getAttribute("data-date");
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const second = page.locator("[data-date]:focus");
  // On the last day of a month there is nothing to the right.
  if ((await second.getAttribute("data-date")) !== start) {
    // The times of the new day replace those on the screen.
    const times = page.waitForResponse((r) => /\/slots\?/.test(r.url()));
    await page.keyboard.press("Enter");
    await times;
  }
  await page.getByRole("button", { name: "18:00", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(next(page)).toBeEnabled();
  await next(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[aria-current=step]")).toBeFocused();
  for (const text of ["Tara", "Taste"]) {
    await page.keyboard.press("Tab");
    if (text === "Tara" && !(await page.getByLabel("Vorname").evaluate((el) => el === document.activeElement))) await page.keyboard.press("Tab");
    await page.keyboard.type(text);
  }
  await page.keyboard.press("Tab");
  await page.keyboard.type("tara@");
  await page.keyboard.press("Enter");
  // The first wrong field has the focus and says what is wrong.
  const email = page.getByLabel("E-Mail", { exact: true });
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription(/ungültig/);
  await email.fill(uniqueEmail("tasten"));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Tara Taste")).toBeVisible();
  await page.getByRole("button", { name: "Jetzt reservieren" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeFocused();
});
