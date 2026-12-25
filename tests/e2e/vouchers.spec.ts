import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantUrl, uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createUser } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";
import { payingRestaurant, stripeInBrowser } from "./payment-world";

let stripe: FakeConnect;
test.beforeAll(async () => {
  // The other files that pay use the same port.
  test.setTimeout(260_000);
  stripe = await startFakeConnect(240_000);
});
test.afterAll(() => stripe.close());

test("a voucher is bought on a phone, opened to print, and a part of it is redeemed", { tag: ["@phone", "@no-desktop"] }, async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const home = await payingRestaurant(stripe, "off");
  await db.insert(schema.voucherSettings).values({ restaurantId: home.restaurant.id, enabled: true });
  await stripeInBrowser(context, stripe);
  await page.goto(tenantUrl(home.restaurant.slug, "/"));
  await page.getByRole("link", { name: "Gutschein verschenken" }).click();
  // Also when it was chosen before the page had its script.
  await page.getByText("100 €", { exact: true }).click();
  await expect(page.getByRole("button", { name: /^Weiter zur Zahlung, 100/ })).toBeVisible();
  await page.getByLabel("Ihre E-Mail-Adresse").fill(uniqueEmail("schenkt"));
  await page.getByRole("button", { name: "Widmung hinzufügen" }).click();
  await page.getByLabel("Für wen").fill("Oma Erna");
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: /^Weiter zur Zahlung, 100/ }).click();
  await expect(page.getByTestId("payment-total")).toHaveText(/^100/);
  await page.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Zahlungspflichtig kaufen, 100/ }).click();
  await expect(page.getByRole("heading", { name: "Bezahlt, hier ist Ihr Gutschein" })).toBeVisible();
  const code = (await page.getByTestId("voucher-code").textContent())!;
  const sheet = await page.request.get(new URL((await page.getByRole("link", { name: "Gutschein öffnen und drucken" }).getAttribute("href"))!, page.url()).toString());
  expect(sheet.headers()["content-type"]).toBe("application/pdf");

  // In March: the waiter's phone reads the square code.
  const till = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const user = await createUser({ role: "service", orgId: home.orgId, restaurantId: home.restaurant.id });
  await loginAs(till, user.email, user.password);
  const staff = await till.newPage();
  await staff.goto(`${TEST_ORIGIN}/admin/vouchers?code=${code}`);
  await expect(staff.getByTestId("voucher-balance")).toContainText("100 €");
  await staff.getByLabel("Rechnung (€)").fill("63,50");
  // The first answer gets lost on the way: the second tap must not take it off again.
  let lost = false;
  await staff.route("**/api/admin/vouchers/redeem", async (route) => {
    if (lost) return route.continue();
    lost = true;
    await route.fetch();
    await route.fulfill({ status: 429, json: { error: "Zu viele Anfragen", code: "RATE_LIMITED" } });
  });
  await staff.getByRole("button", { name: "Einlösen" }).click();
  await expect(staff.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
  await staff.getByRole("button", { name: "Einlösen" }).click();
  await expect(staff.getByTestId("redeemed")).toContainText("63,50 € eingelöst");
  await expect(staff.getByTestId("redeemed")).toContainText("Rest auf dem Gutschein: 36,50 €");
  await expectNoHorizontalOverflow(staff);
  await till.close();
  const [voucher] = await db.select().from(schema.vouchers).where(eq(schema.vouchers.restaurantId, home.restaurant.id));
  const rows = await db.select().from(schema.voucherEntries).where(eq(schema.voucherEntries.voucherId, voucher.id));
  expect(rows.map((e) => e.amount).sort((a, b) => a - b)).toEqual([-6350, 10000]);
});
