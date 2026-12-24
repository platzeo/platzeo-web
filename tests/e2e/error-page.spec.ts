/**
 * A page that breaks in the browser: the person gets a page with a number,
 * and the report we get carries the same one.
 */
import { startFakeGlitchtip, type FakeGlitchtip } from "../helpers/fake-glitchtip";
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test } from "./fixtures";

// One receiver, on the one port the test server reports to.
test.describe.configure({ mode: "serial" });

let tracker: FakeGlitchtip;
test.beforeAll(async () => {
  tracker = await startFakeGlitchtip();
});
test.afterAll(() => tracker.close());

test("a guest sees the number that is in the report", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant();
  await page.route("**/api/booking/*/slots**", (route) => route.fulfill({ json: { slots: [null] } }));
  await page.goto(tenantUrl(restaurant.slug));
  await page.getByRole("button", { name: /^\d{1,2}\. \p{L}+ \d{4}$/u, disabled: false }).first().click();

  await expect(page.getByRole("heading", { name: "Etwas ist schiefgelaufen" })).toBeVisible();
  const reference = await page.getByTestId("error-reference").locator("span").innerText();
  const report = await tracker.waitFor((r) => r.tags.reference === reference);
  expect(report.tags).toMatchObject({ source: "browser", route: "/[slug]", restaurant_id: restaurant.id });
  expect(report.exception.values[0].type).toBe("TypeError");

  // Trying again brings the page back once the cause is gone.
  await page.unroute("**/api/booking/*/slots**");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("heading", { name: restaurant.name }).first()).toBeVisible();
});

test("a page of the admin that breaks leaves the menu standing", async ({ page, context }) => {
  const { restaurant, owner } = await createOwnedRestaurant();
  await loginAs(context, owner.email, owner.password);
  await page.route("**/api/admin/webhooks", (route) => route.fulfill({ json: [null] }));
  await page.goto("/admin/webhooks");

  await expect(page.getByRole("heading", { name: "Etwas ist schiefgelaufen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Reservierungen" })).toBeVisible();
  const reference = await page.getByTestId("error-reference").locator("span").innerText();
  const report = await tracker.waitFor((r) => r.tags.reference === reference);
  expect(report.tags).toMatchObject({ route: "/admin/webhooks", restaurant_id: restaurant.id, role: "restaurant_owner" });
});
