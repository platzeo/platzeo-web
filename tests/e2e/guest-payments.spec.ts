import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantUrl, uniqueEmail } from "../helpers/env";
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
  const response = await page.goto(path);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Greta");
  await page.getByLabel("Nachname").fill("Zahlt");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  return response;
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

test("the card is taken whatever the guest answers to the question about statistics", async ({ page }) => {
  await page.route("https://www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  const measured: string[] = [];
  page.on("request", (r) => /googletagmanager|facebook/.test(r.url()) && measured.push(r.url()));
  // Three restaurants, so each starts without an answer.
  for (const answer of [null, "Nein", "Ja"] as const) {
    const { restaurant } = await payingRestaurant(stripe, "card");
    await db.insert(schema.connections).values([
      { restaurantId: restaurant.id, kind: "ga4", settings: { id: "G-TEST12345" } },
      { restaurantId: restaurant.id, kind: "meta", settings: { id: "123456789012345" } },
    ]);
    const email = uniqueEmail("frage");
    const date = addDaysStr(todayStr(), 3);
    const response = await toLastStep(page, tenantUrl(restaurant.slug, `/?date=${date}&time=18:00&partySize=2`), email);
    await page.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
    const question = page.getByTestId("statistics-consent");
    await expect(question).toBeVisible();
    // The answer leaves alone what is typed into the card field.
    if (answer) await question.getByRole("button", { name: answer }).click();
    await expect(page.getByLabel("Kartennummer")).toHaveValue("4242 4242 4242 4242");
    await page.getByRole("button", { name: "Karte hinterlegen und reservieren" }).click();
    await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
    expect(await reservationOf(email)).toMatchObject([{ status: "confirmed" }]);

    if (answer !== "Ja") {
      expect(measured).toEqual([]);
      continue;
    }
    const events = () => measured.filter((url) => url.includes("facebook")).map((url) => new URL(url).searchParams.get("ev"));
    await expect.poll(events).toEqual(["PageView", "InitiateCheckout", "Schedule"]);
    // Each policy names its own service only: the page Stripe, the frame Google.
    const ofPage = response!.headers()["content-security-policy"];
    const ofFrame = (await page.request.get(`${TEST_ORIGIN}/api/booking/${restaurant.slug}/statistics-frame`)).headers()["content-security-policy"];
    expect([ofPage.includes("js.stripe.com"), ofPage.includes("google")]).toEqual([true, false]);
    expect([ofFrame.includes("stripe"), ofFrame.includes("sandbox allow-scripts;")]).toEqual([false, true]);
  }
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
