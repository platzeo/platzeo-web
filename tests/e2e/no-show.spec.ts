import { eq } from "drizzle-orm";
import { addDaysStr, dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantUrl, uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createUser } from "../helpers/fixtures";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";
import { payingRestaurant, stripeInBrowser } from "./payment-world";

let stripe: FakeConnect;
test.beforeAll(async () => {
  // The other file and the other screen use the same port.
  test.setTimeout(260_000);
  stripe = await startFakeConnect(240_000);
});
test.afterAll(() => stripe.close());

test("the guest reads on the manage page what cancelling means for the deposit, and what became of it", { tag: "@phone" }, async ({ page, context }) => {
  await stripeInBrowser(context, stripe);
  const home = await payingRestaurant(stripe, "deposit");
  const email = uniqueEmail("absage");
  await page.goto(tenantUrl(home.restaurant.slug, `/embed?date=${addDaysStr(todayStr(), 3)}&time=18:00&partySize=2`));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Greta");
  await page.getByLabel("Nachname").fill("Absage");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "40 € anzahlen und reservieren" }).click();
  const window = await opened;
  await window.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await window.getByRole("button", { name: "40 € anzahlen und reservieren" }).click();
  await expect(window.getByRole("heading", { name: "Reservierung bestätigt" })).toBeVisible();

  const mail = await waitForMail({ to: email, subject: "bestätigt" });
  await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
  await expect(page.getByText(/^Kostenlos stornierbar bis /)).toBeVisible();
  // One date and one number of guests: the restaurant changes it.
  await expect(page.getByText("Bitte rufen Sie das Restaurant an, um sie zu ändern.")).toBeVisible();
  await page.getByRole("button", { name: "Reservierung stornieren" }).click();
  await expect(page.getByText("Sie erhalten 40 € zurück, meist in 5 bis 10 Tagen.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Ja, stornieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung storniert" })).toBeVisible();
  await expect(page.getByText("Sie erhalten 40 € zurück, meist in 5 bis 10 Tagen.")).toBeVisible();
});

test("from the setting to the paid fee: a card, a no-show, the fee and its row under Zahlungen", { tag: "@phone" }, async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const home = await payingRestaurant(stripe, "off");
  const user = await createUser({ role: "org_owner", orgId: home.orgId });
  await loginAs(context, user.email, user.password);
  await context.request.post(`${TEST_ORIGIN}/api/platform/impersonate`, { data: { restaurantId: home.restaurant.id } });

  // The owner switches it on.
  // The line about Stripe comes late here, and nothing moves for it.
  await page.route("**/api/platform/my-organisation/payments", async (route) => {
    await new Promise((later) => setTimeout(later, 1500));
    await route.continue();
  });
  await page.goto(`${TEST_ORIGIN}/admin/settings?tab=booking`);
  await page.getByRole("button", { name: "Mehr", exact: true }).click();
  const save = page.getByRole("button", { name: "Speichern" });
  await expect(save).toBeVisible();
  const place = (await save.boundingBox())!.y;
  await expect(page.getByTestId("payment-account-state")).toBeVisible();
  expect((await save.boundingBox())!.y).toBe(place);
  await page.getByLabel("No-Show-Schutz").selectOption("card");
  await page.getByLabel("Betrag pro Person (€)").fill("25");
  await page.getByLabel("Ab … Personen", { exact: true }).fill("2");
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gespeichert")).toBeVisible();

  // A guest reads it under the party size and leaves a card.
  const guests = await browser.newContext();
  await stripeInBrowser(guests, stripe);
  const guest = await guests.newPage();
  const email = uniqueEmail("noshow");
  await guest.goto(tenantUrl(home.restaurant.slug, `/?date=${addDaysStr(todayStr(), 3)}`));
  await expect(guest.getByTestId("guarantee-hint")).toHaveText("Ab 2 Personen sichern wir den Tisch mit einer Karte. Abgebucht wird nur, wenn Sie nicht kommen oder zu spät absagen.");
  await guest.goto(tenantUrl(home.restaurant.slug, `/embed?date=${addDaysStr(todayStr(), 3)}&time=18:00&partySize=2`));
  await guest.getByRole("button", { name: "Weiter", exact: true }).click();
  await guest.getByLabel("Vorname").fill("Greta");
  await guest.getByLabel("Nachname").fill("Fehlt");
  await guest.getByLabel("E-Mail", { exact: true }).fill(email);
  await guest.getByRole("button", { name: "Weiter", exact: true }).click();
  const opened = guests.waitForEvent("page");
  await guest.getByRole("button", { name: "Karte hinterlegen und reservieren" }).click();
  const window = await opened;
  await window.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await window.getByRole("button", { name: "Karte hinterlegen und reservieren" }).click();
  await expect(window.getByRole("heading", { name: "Reservierung bestätigt" })).toBeVisible();
  await guests.close();

  // Two hours after they should have come, nobody has.
  const [{ id }] = await db
    .select({ id: schema.reservations.id })
    .from(schema.reservations)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
    .where(eq(schema.guests.email, email));
  const began = new Date(Date.now() - 2 * 3_600_000);
  await db.update(schema.reservations).set({ date: dateStrInTz(began), time: timeStrInTz(began) }).where(eq(schema.reservations.id, id));

  const open = () => page.goto(`${TEST_ORIGIN}/admin/open?r=${home.restaurant.id}&reservation=${id}`);
  await open();
  const payment = page.getByTestId("reservation-payment");
  await expect(payment).toContainText("Karte hinterlegt, bis 50 €");
  await expect(payment).toContainText("kann das Restaurant bis zu 50 € berechnen");
  await page.getByRole("button", { name: "No-Show markieren" }).click();
  await page.getByRole("button", { name: "Ja, No-Show" }).click();
  await expect(page.getByText("Als No-Show markiert.")).toBeVisible();

  await open();
  await payment.getByRole("button", { name: "Gebühr einziehen" }).click();
  await payment.getByLabel("Gebühr (€)").fill("30");
  await expectNoHorizontalOverflow(page);
  await payment.getByRole("button", { name: "Einziehen", exact: true }).click();
  await expect(payment).toContainText("Gebühr von 30 € eingezogen");

  await page.goto(`${TEST_ORIGIN}/admin/payments`);
  await expect(page.getByText("No-Show-Gebühr").filter({ visible: true })).toHaveCount(1);
  await expect(page.getByTestId("next-payout")).toContainText("auf DE•• 4321");
  await expectNoHorizontalOverflow(page);
});
