import { createOwnedRestaurant, createPlatformAdmin, createUser } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, loginAs, loginThroughForm, test } from "./fixtures";

test("the admin area sends a visitor without a session to the login", async ({ page }) => {
  await page.goto("/admin/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
});

test("a link into the admin is followed after the login", async ({ page }) => {
  const home = await createOwnedRestaurant();
  await page.goto("/admin/guests");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fadmin%2Fguests$/);
  await page.getByLabel("E-Mail").fill(home.owner.email);
  await page.getByLabel("Passwort").fill(home.owner.password);
  await page.getByRole("button", { name: /anmelden/i }).click();
  await expect(page).toHaveURL(/\/admin\/guests$/);
  await expect(page.getByRole("heading", { name: "Gäste" })).toBeVisible();
});

test("the login does not follow a return address that leaves the admin", async ({ page }) => {
  const home = await createOwnedRestaurant();
  await page.goto("/login?callbackUrl=" + encodeURIComponent("https://example.test/admin"));
  await page.getByLabel("E-Mail").fill(home.owner.email);
  await page.getByLabel("Passwort").fill(home.owner.password);
  await page.getByRole("button", { name: /anmelden/i }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
});

test("an owner logs in through the form and lands on the dashboard", async ({ page, issues }) => {
  const home = await createOwnedRestaurant();
  await loginThroughForm(page, home.owner.email, home.owner.password);
  await page.waitForURL("**/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("a wrong password shows an error and stays on the login page", async ({ page }) => {
  const home = await createOwnedRestaurant();
  await loginThroughForm(page, home.owner.email, "Falsches-Passwort-1");
  await expect(page.getByText(/falsch|ungültig|fehlgeschlagen/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("a platform admin lands in the platform area", async ({ page }) => {
  const admin = await createPlatformAdmin();
  await loginThroughForm(page, admin.email, admin.password);
  await page.waitForURL("**/platform/overview");
});

test("loginAs gives the browser a session without the form", async ({ page, context }) => {
  const home = await createOwnedRestaurant();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});

test("a host cannot open the platform area", async ({ page, context }) => {
  const home = await createOwnedRestaurant();
  const host = await createUser({ role: "host", restaurantId: home.restaurant.id });
  await loginAs(context, host.email, host.password);
  await page.goto("/platform/restaurants");
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
});
