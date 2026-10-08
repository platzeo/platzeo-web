/**
 * The button under each plan on /preise does what its label says for
 * whoever clicks it: signup with the plan remembered, the billing page with
 * the plan opened, or a sentence in place. It never starts a checkout.
 */
import { billingWorld, inDays, member } from "./billing-world";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const planButton = (page: Page, plan: string) => page.locator(`button[data-plan="${plan}"]`);

async function openPricing(page: Page): Promise<void> {
  await page.goto("/preise");
  await expect(planButton(page, "starter")).toBeVisible();
  await expect(planButton(page, "pro")).toBeVisible();
  await expect(planButton(page, "kette")).toBeVisible();
}

test("a visitor is taken to the signup with the plan remembered", async ({ page }) => {
  let checkoutCalls = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/billing/checkout")) checkoutCalls++;
  });
  await openPricing(page);
  await planButton(page, "pro").click();
  await page.waitForURL("**/signup?plan=pro");
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(checkoutCalls).toBe(0);

  await openPricing(page);
  await planButton(page, "kette").click();
  await page.waitForURL("**/signup?plan=kette");
});

test("an owner in the trial lands on the billing page with the plan opened", async ({ page, context }) => {
  const { owner } = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(8) });
  await loginAs(context, owner.email, owner.password);
  await openPricing(page);
  await planButton(page, "pro").click();
  await page.waitForURL("**/admin/billing**");
  const plans = page.locator("section#plans");
  await expect(plans).toContainText("Sie buchen Pro für 28 € pro Monat");
  await expect(plans.getByRole("button", { name: "Weiter zur Zahlung" })).toBeVisible();
  // The parameter is used once; a reload starts clean.
  await expect(page).toHaveURL(/\/admin\/billing$/);
});

test("a subscribed owner gets the plan change with its price, not a second checkout", async ({ page, context }) => {
  const renews = inDays(15);
  const { owner } = await billingWorld({ plan: "starter", currentPeriodEnd: renews });
  await loginAs(context, owner.email, owner.password);
  // What the preview answers with a Stripe key.
  await page.route("**/api/billing/plan/preview", (route) =>
    route.fulfill({
      json: {
        kind: "upgrade",
        from: "starter",
        to: "pro",
        dueNowCents: 1000,
        currency: "eur",
        nextAmountCents: 2800,
        effectiveAt: renews.toISOString(),
        restaurantCount: 1,
        restaurantLimit: 2,
      },
    }),
  );
  await openPricing(page);
  await planButton(page, "pro").click();
  await page.waitForURL("**/admin/billing**");
  const plans = page.locator("section#plans");
  await expect(plans).toContainText("Heute werden 10,00 € abgebucht");
  await expect(plans.getByRole("button", { name: "Jetzt zu Pro wechseln" })).toBeVisible();

  // The plan they already have: a sentence, nothing to confirm.
  await openPricing(page);
  await planButton(page, "starter").click();
  await page.waitForURL("**/admin/billing**");
  await expect(plans).toContainText("Sie nutzen den Tarif Starter bereits.");
  await expect(plans.getByRole("button", { name: /Jetzt zu|Weiter zur Zahlung/ })).toHaveCount(0);
});

test("without the right to manage billing the button says so in place", async ({ page, context }) => {
  const { restaurants } = await billingWorld({ plan: "starter" });
  const manager = await member(restaurants[0].restaurant.id, "manager");
  await loginAs(context, manager.email, manager.password);
  await openPricing(page);
  await planButton(page, "pro").click();
  const message = page.getByRole("alert").filter({ hasText: "dürfen den Tarif aber nicht ändern" });
  await expect(message).toHaveText(
    "Sie sind angemeldet, dürfen den Tarif aber nicht ändern. Das kann die Inhaberin oder der Inhaber Ihres Restaurants.",
  );
  await expect(page).toHaveURL(/\/preise$/);
  await expect(planButton(page, "pro")).toBeEnabled();
  await expectNoHorizontalOverflow(page);
});
