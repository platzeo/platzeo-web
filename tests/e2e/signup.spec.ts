import { eq } from "drizzle-orm";
import { PLANS, TRIAL_DAYS } from "@/lib/billing/plans";
import { db, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";

const PASSWORD = "Sicheres-Passwort-2026";

/** Fill the one screen of /signup and send it. */
async function signUp(page: Page, email: string, slug: string, path = "/signup"): Promise<void> {
  await page.goto(path);
  await page.getByLabel("Vorname").fill("Maria");
  await page.getByLabel("Nachname").fill("Müller");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByLabel("Name des Restaurants").fill("Trattoria Testa");
  await page.getByRole("button", { name: "Adresse ändern" }).click();
  await page.getByLabel("Adresse Ihrer Buchungsseite").fill(slug);
  await page.getByRole("button", { name: /Tage-Test starten/ }).click();
}

/** The plan of the organisation the restaurant belongs to (the restaurant has none of its own). */
async function planOfRestaurant(slug: string): Promise<{ organisation: string }> {
  const [row] = await db
    .select({ organisation: schema.organisations.plan })
    .from(schema.restaurants)
    .innerJoin(schema.organisations, eq(schema.organisations.id, schema.restaurants.orgId))
    .where(eq(schema.restaurants.slug, slug));
  return row;
}

test("a new owner signs up on one screen and lands in the dashboard, signed in", { tag: "@phone" }, async ({ page, issues }) => {
  const email = uniqueEmail("owner");
  const slug = uniqueSlug("trattoria");

  await page.goto("/signup");
  await expectNoHorizontalOverflow(page);
  await signUp(page, email, slug);

  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  // The address waits for its confirmation; the admin works all the same.
  await expect(page.getByText("Bitte bestätigen Sie Ihre E-Mail-Adresse")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // The link in the mail confirms it, and the note is gone.
  const mail = await waitForMail({ to: email, subject: "Bitte bestätigen Sie Ihre E-Mail-Adresse" });
  await page.goto(toTestUrl(mailLink(mail, "/invite/verify?token=")));
  await expect(page.getByRole("heading", { name: "E-Mail-Adresse bestätigt" })).toBeVisible();
  await page.getByRole("link", { name: "Weiter zu platzeo" }).click();
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await expect(page.getByText("Bitte bestätigen Sie Ihre E-Mail-Adresse")).toHaveCount(0);
  expect(issues.all()).toEqual([]);
});

test("the address of the booking page follows the name until it is changed", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Name des Restaurants").fill("Mühle am See");
  await expect(page.getByText("muehle-am-see.platzeo.de")).toBeVisible();
  await expect(page.getByLabel("Adresse Ihrer Buchungsseite")).toHaveCount(0);
  await page.getByRole("button", { name: "Adresse ändern" }).click();
  await page.getByLabel("Adresse Ihrer Buchungsseite").fill("muehle");
  await page.getByLabel("Name des Restaurants").fill("Mühle am Fluss");
  await expect(page.getByLabel("Adresse Ihrer Buchungsseite")).toHaveValue("muehle");
});

test("an address that has an account is refused at its field and points to the login", async ({ page }) => {
  const email = uniqueEmail("twice");
  await signUp(page, email, uniqueSlug("erste"));
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await page.context().clearCookies();

  const second = uniqueSlug("zweite");
  await signUp(page, email, second);
  await expect(page.getByText("Zu dieser E-Mail-Adresse gibt es bereits ein Konto.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Mit dieser Adresse anmelden" })).toHaveAttribute(
    "href",
    `/login?email=${encodeURIComponent(email)}`,
  );
  expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, second))).toEqual([]);
});

test("a slug that is taken is refused at its field", async ({ page }) => {
  const slug = uniqueSlug("vergeben");
  await signUp(page, uniqueEmail("first"), slug);
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await page.context().clearCookies();

  await signUp(page, uniqueEmail("second"), slug);
  await expect(page.getByText("Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere.")).toBeVisible();
  await expect(page.getByLabel("Adresse Ihrer Buchungsseite")).toHaveValue(slug);
});

// A reload used to empty the form (finding M-037). The password is never kept.
test("the form keeps its entries across a reload, and /signup?plan=max names the plan", async ({ page }) => {
  const email = uniqueEmail("entwurf");
  // A slow connection: the form is filled in before the server said anything.
  let slow = true;
  await page.route("**/api/signup", (route) => (slow ? undefined : route.continue()));
  await page.goto("/signup?plan=max");
  await expect(page.getByText(PLANS.kette.name, { exact: true })).toBeVisible();
  await page.getByLabel("Vorname").fill("Maria");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByLabel("Name des Restaurants").fill("Trattoria Testa");

  slow = false;
  await page.reload();
  await expect(page.getByLabel("Vorname")).toHaveValue("Maria");
  await expect(page.getByLabel("E-Mail-Adresse")).toHaveValue(email);
  await expect(page.getByLabel("Name des Restaurants")).toHaveValue("Trattoria Testa");
  await expect(page.getByText("trattoria-testa.platzeo.de")).toBeVisible();
  await expect(page.getByLabel("Passwort")).toHaveValue("");
});

// The pricing page sends visitors here with the plan they clicked.
test("signup shows the plan chosen on the pricing page and stores it", async ({ page }) => {
  const plan = PLANS.pro;
  const slug = uniqueSlug("tarif");
  await page.goto("/signup?plan=pro");

  const note = page.getByText("Gewählter Tarif:");
  await expect(note).toBeVisible();
  await expect(note).toContainText(plan.name);
  await expect(note).toContainText(`${plan.priceEur} € pro Monat`);
  await expect(note).toContainText(`${plan.reservationQuota} Online-Reservierungen`);
  await expect(page.getByText(/Es wird nichts automatisch abgebucht/)).toBeVisible();
  await expect(page.getByText(/kein Reservierungslimit und enthält das Treueprogramm/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Anderen Tarif wählen" })).toHaveAttribute("href", "/preise");
  await expectNoHorizontalOverflow(page);

  await signUp(page, uniqueEmail("tarif"), slug, "/signup?plan=pro");
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  expect(await planOfRestaurant(slug)).toEqual({ organisation: "pro" });
});

test("signup without a plan, or with one that does not exist, names no plan and starts as Starter", async ({
  page,
}) => {
  await page.goto("/signup");
  await expect(page.getByLabel("Vorname")).toBeVisible();
  await expect(page.getByText("Gewählter Tarif:")).toHaveCount(0);
  await expect(page.getByText(`Die Testphase dauert ${TRIAL_DAYS} Tage`, { exact: false })).toBeVisible();

  const slug = uniqueSlug("ohne");
  await signUp(page, uniqueEmail("ohne"), slug, "/signup?plan=gold");
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  expect(await planOfRestaurant(slug)).toEqual({ organisation: "starter" });

  await page.context().clearCookies();
  await page.goto("/signup?plan=gold");
  await expect(page.getByLabel("Vorname")).toBeVisible();
  await expect(page.getByText("Gewählter Tarif:")).toHaveCount(0);
});

test("the login page signs in with a code from the mail", async ({ page }) => {
  const email = uniqueEmail("code");
  await signUp(page, email, uniqueSlug("code"));
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  await page.context().clearCookies();

  await page.goto(`/login?email=${encodeURIComponent(email)}`);
  await expect(page.getByLabel("E-Mail")).toHaveValue(email);
  await page.getByRole("button", { name: "Ohne Passwort: Code per E-Mail" }).click();
  await page.getByRole("button", { name: "Code senden" }).click();
  const mail = await waitForMail({ to: email, subject: "Ihr Anmeldecode" });
  const code = /(\d{6})/.exec(mail.subject)![1];
  await page.getByLabel("Code aus der E-Mail").fill(code);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await page.waitForURL("**/admin/dashboard", { timeout: 20_000 });
  // The code proved the mailbox: the address counts as confirmed.
  await expect(page.getByText("Bitte bestätigen Sie Ihre E-Mail-Adresse")).toHaveCount(0);
});
