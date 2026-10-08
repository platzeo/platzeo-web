import { eq } from "drizzle-orm";
import { PLANS, TRIAL_DAYS } from "@/lib/billing/plans";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail, uniqueSlug } from "../helpers/env";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";

const PASSWORD = "Sicheres-Passwort-2026";

/** The screen after signup: it sends the owner to the mail, nowhere else. */
const SUCCESS_HEADING = "Bitte prüfen Sie Ihr Postfach";

/** Walk through the three steps of /signup until the account is created. */
async function signUp(page: Page, email: string, slug: string, path = "/signup"): Promise<void> {
  await page.goto(path);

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
  await expect(page.getByRole("heading", { name: SUCCESS_HEADING })).toBeVisible();
}

/** What the screen after signup shows, as one string. */
async function successScreenText(page: Page): Promise<string> {
  return (await page.locator("body").innerText()).replace(/\s+/g, " ").trim();
}

async function planOfRestaurant(slug: string): Promise<{ restaurant: string; organisation: string }> {
  const [row] = await db
    .select({ restaurant: schema.restaurants.plan, organisation: schema.organisations.plan })
    .from(schema.restaurants)
    .innerJoin(schema.organisations, eq(schema.organisations.id, schema.restaurants.orgId))
    .where(eq(schema.restaurants.slug, slug));
  return row;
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
  const firstScreen = await successScreenText(page);

  const second = uniqueSlug("zweite");
  await signUp(page, email, second);
  // Word for word the same screen, and true for both: it speaks of "a new
  // account" and of a mail, not of an account that was just created.
  expect(await successScreenText(page)).toBe(firstScreen);
  expect(firstScreen).not.toMatch(/Konto erstellt|Test läuft/);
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

  await expect(page.getByText("Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere.")).toBeVisible();
  await expect(page.getByPlaceholder("bella-italia-mitte")).toHaveValue(slug);
});

// Back on step 2 used to leave the page, Forward returned to an empty step 1
// and a reload emptied the form (finding M-037).
test("the wizard keeps its entries across Back, Forward and a reload, and /signup?plan=max names the plan", async ({ page }) => {
  const email = uniqueEmail("entwurf");
  await page.goto("/preise");
  await page.goto("/signup?plan=max");
  await expect(page.getByText(PLANS.kette.name, { exact: true })).toBeVisible();
  await page.getByPlaceholder("Maria", { exact: true }).fill("Maria");
  await page.getByPlaceholder("Müller", { exact: true }).fill("Müller");
  await page.getByPlaceholder("maria@restaurant.de").fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByPlaceholder("Bella Italia Mitte").fill("Trattoria Testa");
  await expect(page.getByPlaceholder("bella-italia-mitte")).toHaveValue("trattoria-testa");

  await page.goBack();
  await expect(page).toHaveURL(/\/signup\?plan=max$/);
  await expect(page.getByPlaceholder("maria@restaurant.de")).toHaveValue(email);
  await page.goForward();
  await expect(page.getByPlaceholder("Bella Italia Mitte")).toHaveValue("Trattoria Testa");

  await page.reload();
  await expect(page.getByPlaceholder("Bella Italia Mitte")).toHaveValue("Trattoria Testa");
  await expect(page.getByPlaceholder("bella-italia-mitte")).toHaveValue("trattoria-testa");

  // From step 1, Back leaves for the page the visitor came from.
  await page.getByRole("button", { name: "Einen Schritt zurück" }).click();
  await expect(page.getByPlaceholder("maria@restaurant.de")).toHaveValue(email);
  await page.goBack();
  await expect(page).toHaveURL(/\/preise$/);
});

// After signup nothing forwards anywhere: the account has no password yet
// and the next step is the link in the invite mail (finding TT-014). The
// screen used to say "Sie werden zu Ihrem Dashboard weitergeleitet" next to
// a spinner that never ended.
test("the screen after signup names the address and sends the owner to the invite mail", async ({
  page,
  issues,
}) => {
  const email = uniqueEmail("waiting");
  await signUp(page, email, uniqueSlug("wartet"));

  await expect(page.getByText(email)).toBeVisible();
  const text = await successScreenText(page);
  expect(text).toContain("Wir haben eine E-Mail an");
  expect(text).toContain("72 Stunden");
  expect(text).toContain(`Die Testphase dauert ${TRIAL_DAYS} Tage`);
  expect(text).toContain("nichts automatisch abgebucht");
  // Nothing that does not happen: no redirect, no spinner.
  expect(text).not.toMatch(/weitergeleitet|Wird geladen|Dashboard/);
  await page.waitForTimeout(1500);
  expect(new URL(page.url()).pathname).toBe("/signup");

  // The two ways on that exist.
  await expect(page.getByRole("link", { name: "Passwort vergessen" })).toHaveAttribute("href", "/forgot-password");
  await expect(page.getByRole("link", { name: "Zur Anmeldung" })).toHaveAttribute("href", "/login");
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);

  // The mail the screen speaks of exists and carries the link.
  const mail = await waitForMail({ to: email, subject: "Konto aktivieren" });
  expect(mailLink(mail, "/invite?token=")).toContain("/invite?token=");
});

// The pricing page sends visitors here with the plan they clicked.
test("signup shows the plan chosen on the pricing page and stores it", async ({ page }) => {
  const plan = PLANS.pro;
  const slug = uniqueSlug("tarif");
  await page.goto("/signup?plan=pro");

  const note = page.getByText("Gewählter Tarif:");
  await expect(note).toBeVisible();
  await expect(note).toContainText(plan.name);
  await expect(note).toContainText(`${plan.priceEur}\u00a0€ pro Monat`);
  await expect(note).toContainText(`${plan.reservationQuota} Online-Reservierungen`);
  await expect(page.getByText(/Es wird nichts automatisch abgebucht/)).toBeVisible();
  await expect(page.getByText(/kein Reservierungslimit und enthält das Treueprogramm/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Anderen Tarif wählen" })).toHaveAttribute("href", "/preise");
  await expectNoHorizontalOverflow(page);

  await signUp(page, uniqueEmail("tarif"), slug, "/signup?plan=pro");
  expect(await planOfRestaurant(slug)).toEqual({ restaurant: "pro", organisation: "pro" });
});

test("signup without a plan, or with one that does not exist, names no plan and starts as Starter", async ({
  page,
}) => {
  await page.goto("/signup");
  await expect(page.getByPlaceholder("Maria", { exact: true })).toBeVisible();
  await expect(page.getByText("Gewählter Tarif:")).toHaveCount(0);
  await expect(page.getByText(/Es wird nichts automatisch abgebucht/)).toBeVisible();

  const slug = uniqueSlug("ohne");
  await signUp(page, uniqueEmail("ohne"), slug, "/signup?plan=gold");
  expect(await planOfRestaurant(slug)).toEqual({ restaurant: "starter", organisation: "starter" });

  await page.goto("/signup?plan=gold");
  await expect(page.getByPlaceholder("Maria", { exact: true })).toBeVisible();
  await expect(page.getByText("Gewählter Tarif:")).toHaveCount(0);
});
