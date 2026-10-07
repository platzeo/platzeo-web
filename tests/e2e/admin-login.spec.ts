import { createOwnedRestaurant, createPlatformAdmin, createUser } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, loginAs, loginThroughForm, test } from "./fixtures";

test("the admin area sends a visitor without a session to the login", async ({ page }) => {
  await page.goto("/admin/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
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
  await page.waitForURL("**/platform/restaurants");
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
