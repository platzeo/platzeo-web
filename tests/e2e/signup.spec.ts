import { tenantUrl, uniqueEmail, uniqueSlug } from "../helpers/env";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, knownBug, test, type Page } from "./fixtures";

const PASSWORD = "Sicheres-Passwort-2026";

/** Walk through the three steps of /signup until the account is created. */
async function signUp(page: Page, email: string, slug: string): Promise<void> {
  await page.goto("/signup");

  // Step 1: the person. (The labels of this form are not tied to their
  // inputs, finding TT-015, so the fields are found by placeholder.)
  await page.getByPlaceholder("Maria", { exact: true }).fill("Maria");
  await page.getByPlaceholder("Müller", { exact: true }).fill("Müller");
  await page.getByPlaceholder("maria@restaurant.de").fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();

  // Step 2: the restaurant.
  await page.getByPlaceholder("Bella Italia Mitte").fill("Trattoria Testa");
  await page.getByPlaceholder("bella-italia-mitte").fill(slug);
  await page.getByPlaceholder("Berlin", { exact: true }).fill("Hamburg");
  await page.getByRole("button", { name: /Weiter zu den Einstellungen/ }).click();

  // Step 3: booking settings, defaults kept.
  await page.getByRole("button", { name: /14-Tage-Test starten/ }).click();
  await expect(page.getByRole("heading", { name: "Konto erstellt!" })).toBeVisible();
}

test("a new owner signs up, sets a password from the invite mail, logs in and reaches the dashboard", async ({
  page,
  issues,
}) => {
  const email = uniqueEmail("owner");
  const slug = uniqueSlug("trattoria");

  await signUp(page, email, slug);
  await expectNoHorizontalOverflow(page);

  // The invite mail leads to the page where the password is set.
  const mail = await waitForMail({ to: email, subject: "Konto aktivieren" });
  await page.goto(toTestUrl(mailLink(mail, "/invite?token=")));
  await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Passwort bestätigen").fill(PASSWORD);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Konto aktivieren" }).click();

  // The page forwards to the login after a few seconds.
  await page.waitForURL("**/login", { timeout: 15_000 });
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByRole("button", { name: "Anmelden" }).click();

  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("the form keeps the owner on step 1 until name and address are valid", async ({ page }) => {
  await page.goto("/signup");
  const next = page.getByRole("button", { name: "Weiter", exact: true });
  await expect(next).toBeDisabled();

  await page.getByPlaceholder("Maria", { exact: true }).fill("Maria");
  await page.getByPlaceholder("Müller", { exact: true }).fill("Müller");
  await page.getByPlaceholder("maria@restaurant.de").fill("keine-adresse");
  await next.click();
  await expect(page.getByText("Ungültige E-Mail-Adresse")).toBeVisible();
  await expect(page.getByPlaceholder("Bella Italia Mitte")).toHaveCount(0);
});

// Signup does not reveal whether an address has an account: the second
// attempt ends on the same screen, creates nothing and mails the owner.
test("signing up again with a registered address looks the same and tells the owner by mail", async ({ page }) => {
  const email = uniqueEmail("twice");
  await signUp(page, email, uniqueSlug("erste"));

  const second = uniqueSlug("zweite");
  await signUp(page, email, second);
  await waitForMail({ to: email, subject: "Sie haben bereits ein platzeo-Konto" });

  const response = await page.goto(tenantUrl(second));
  expect(response?.status()).toBe(404);
});

test("a slug that is taken sends the owner back to step 2", async ({ page }) => {
  const slug = uniqueSlug("vergeben");
  await signUp(page, uniqueEmail("first"), slug);

  await page.goto("/signup");
  await page.getByPlaceholder("Maria", { exact: true }).fill("Maria");
  await page.getByPlaceholder("Müller", { exact: true }).fill("Müller");
  await page.getByPlaceholder("maria@restaurant.de").fill(uniqueEmail("second"));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByPlaceholder("Bella Italia Mitte").fill("Zweites Lokal");
  await page.getByPlaceholder("bella-italia-mitte").fill(slug);
  await page.getByRole("button", { name: /Einstellungen überspringen/ }).click();

  await expect(page.getByText("Dieser URL-Slug ist bereits vergeben.")).toBeVisible();
  await expect(page.getByPlaceholder("bella-italia-mitte")).toHaveValue(slug);
});

// After signup nothing forwards anywhere: the account has no password yet
// and the next step is the link in the invite mail. The screen says "Sie
// werden zu Ihrem Dashboard weitergeleitet" next to a spinner, and never
// mentions the mail.
knownBug("TT-014", "the screen after signup tells the owner to open the invite mail", async ({ page }) => {
  await signUp(page, uniqueEmail("waiting"), uniqueSlug("wartet"));
  await expect(page.getByText(/E-Mail|Postfach/)).toBeVisible({ timeout: 3000 });
});
