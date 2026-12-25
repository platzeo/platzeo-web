import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";
import { payingRestaurant, stripeInBrowser } from "./payment-world";

// One stand-in for Stripe, on one port.
test.describe.configure({ mode: "serial" });

let stripe: FakeConnect;
test.beforeAll(async () => {
  // The other file and the other screen use the same port.
  test.setTimeout(260_000);
  stripe = await startFakeConnect(240_000);
});
test.afterAll(() => stripe.close());
test.beforeEach(({ context }) => stripeInBrowser(context, stripe));

/** Up to the last step of the form, with a day and a time from the address of the embed. */
async function toLastStep(page: Page, path: string, email: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Greta");
  await page.getByLabel("Nachname").fill("Zahlt");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
}

const reservationOf = async (email: string) =>
  (await db.select({ row: schema.reservations }).from(schema.reservations).innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId)).where(eq(schema.guests.email, email))).map((r) => r.row);

test("a guest leaves a card in the last step, a declined one first, and gets one reservation", { tag: "@phone" }, async ({ page }) => {
  const { restaurant } = await payingRestaurant(stripe, "card");
  const email = uniqueEmail("karte");
  const scripts: string[] = [];
  page.on("request", (r) => r.url().includes("stripe.com") && scripts.push(r.url()));
  await page.goto(tenantUrl(restaurant.slug));
  const day = Number(addDaysStr(todayStr(), 3).slice(8, 10));
  if (addDaysStr(todayStr(), 3).slice(0, 7) !== todayStr().slice(0, 7)) await page.getByRole("button", { name: "Nächster Monat" }).click();
  await page.getByRole("button", { name: new RegExp(`^${day}\\. `) }).click();
  await page.getByRole("button", { name: "18:00", exact: true }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Greta");
  await page.getByLabel("Nachname").fill("Zahlt");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  // Nothing of Stripe is loaded before the card is asked for.
  expect(scripts).toEqual([]);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();

  await expect(page.getByTestId("payment-terms")).toContainText("Heute wird nichts abgebucht.");
  await page.getByLabel("Kartennummer").fill("4000 0000 0000 0002");
  await expectNoHorizontalOverflow(page);
  const button = page.getByRole("button", { name: "Karte hinterlegen und reservieren" });
  await button.click();
  await expect(page.getByText("Ihre Karte wurde abgelehnt.")).toBeVisible();
  expect(await reservationOf(email)).toMatchObject([{ status: "pending", waitingFor: "payment" }]);

  await page.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await button.click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  expect(await reservationOf(email)).toMatchObject([{ status: "confirmed" }]);
});

test("from a website the deposit is paid in a window of our own, and the form there goes on", async ({ page, context }) => {
  const { restaurant } = await payingRestaurant(stripe, "deposit");
  const email = uniqueEmail("anzahlung");
  const date = addDaysStr(todayStr(), 3);
  await toLastStep(page, tenantUrl(restaurant.slug, `/embed?date=${date}&time=18:00&partySize=4`), email);
  await expect(page.getByLabel("Kartennummer")).toHaveCount(0);
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "80 € anzahlen und reservieren" }).click();
  const window = await opened;
  await window.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await window.getByRole("button", { name: "80 € anzahlen und reservieren" }).click();
  await expect(window.getByRole("heading", { name: "Reservierung bestätigt" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  expect(await reservationOf(email)).toMatchObject([{ status: "confirmed" }]);
});
