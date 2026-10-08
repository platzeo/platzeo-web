import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, TRIAL_DAYS } from "@/lib/billing/plans";
import { expect, expectNoHorizontalOverflow, knownBug, knownBugIn, test, type Page } from "./fixtures";

// Every project (desktop 1440 px, tablet 820 px, phone 390 px) opens each
// public page of the main site.
const PAGES = [
  "/",
  "/preise",
  "/features",
  "/dokumentation",
  "/api-referenz",
  "/agb",
  "/datenschutz",
  "/impressum",
  "/status",
  "/login",
  "/signup",
];

// Pages that scroll sideways on a phone: the long word in the main heading
// ("Datenschutzerklärung") does not wrap at 390 px. /agb had the same
// problem and now carries a soft hyphen in "Geschäftsbedingungen".
const TOO_WIDE_ON_PHONE: Record<string, string> = {
  "/datenschutz": "TT-018",
  "/impressum": "TT-018",
};

for (const path of PAGES) {
  test(`${path} renders without errors and fits the screen`, async ({ page, issues }) => {
    if (TOO_WIDE_ON_PHONE[path]) knownBugIn(["phone"], TOO_WIDE_ON_PHONE[path]);
    const response = await page.goto(path);
    expect(response?.status(), `status of ${path}`).toBe(200);

    // Hydration finishes after load; give late console errors a moment.
    await page.waitForLoadState("load");
    await page.waitForTimeout(400);

    expect(await page.title()).not.toBe("");
    expect(issues.all()).toEqual([]);
    await expectNoHorizontalOverflow(page);
  });
}

// Pages without a main heading, which screen readers and search engines
// rely on. /login shows the logo and a paragraph only.
const NO_HEADING: Record<string, string> = { "/login": "TT-017" };

async function expectMainHeading(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("h1").first()).toBeVisible({ timeout: 5000 });
}

for (const path of PAGES) {
  const title = `${path} has a main heading`;
  const finding = NO_HEADING[path];
  if (finding) knownBug(finding, title, ({ page }) => expectMainHeading(page, path));
  else test(title, ({ page }) => expectMainHeading(page, path));
}

test("the page that does not exist answers 404 with the site's own page", async ({ page }) => {
  const response = await page.goto("/diese-seite-gibt-es-nicht");
  expect(response?.status()).toBe(404);
  await expectNoHorizontalOverflow(page);
});

// ── Plan facts ───────────────────────────────────────────────────────
// lib/billing/plans.ts is the one source for names, prices, quotas and
// limits. These tests read the same file, so they fail when a page types a
// number of its own again or falls back to an old name.

/** The page as a visitor reads it: one line, non-breaking spaces as spaces. */
async function pageText(page: Page, path: string): Promise<string> {
  await page.goto(path);
  await expect(page.locator("h1").first()).toBeVisible();
  return (await page.locator("body").innerText()).replace(/[\s\u00a0]+/g, " ");
}

test("the pricing page shows every plan with its price, quota and restaurant limit", async ({ page }) => {
  const text = await pageText(page, "/preise");
  for (const plan of PLAN_LIST) {
    // The plan name is set in capitals by CSS; innerText reports it that way.
    expect(text.toLowerCase()).toContain(plan.name.toLowerCase());
    expect(text).toContain(`€${plan.priceEur}`);
    expect(text).toContain(plan.restaurantLimit === 1 ? "1 Restaurant" : `${plan.restaurantLimit} Restaurants`);
    expect(text).toContain(
      plan.reservationQuota == null
        ? "Unbegrenzte Online-Reservierungen"
        : `Bis zu ${plan.reservationQuota} Online-Reservierungen / Monat`,
    );
  }
  expect(text).toContain(`${TRIAL_DAYS} Tage kostenlos testen`);
  expect(text).toContain(`+€${LOYALTY_ADDON.priceEur}`);
  expect(text).toContain(`€${RESERVATION_PACK.priceEur}`);
  expect(text).toContain(`/ ${RESERVATION_PACK.size} Reservierungen`);
  expect(text).toContain(`bis zu ${RESERVATION_PACK.maxQuantity} Pakete`);
});

test("the pricing page says how the subscription behaves and promises nothing that is not built", async ({
  page,
}) => {
  const text = await pageText(page, "/preise");
  // What counts, and what happens at the limit, after the trial, on a
  // failed payment, on cancellation and on a plan change.
  for (const phrase of [
    "Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nie",
    "vor ihrem Beginn storniert, wird sie wieder gutgeschrieben",
    "No-Shows) zählen",
    "aus Kulanz kostenlos",
    "zusammen mit Ihrer Telefonnummer",
    "Es wird nichts automatisch abgebucht",
    "Ihre Daten bleiben erhalten",
    "Eine jährliche Abrechnung gibt es nicht",
    "Die Kündigung wirkt zum Ende des laufenden Abrechnungszeitraums",
    "Upgrades gelten sofort und werden anteilig abgerechnet",
    "Downgrades greifen zum nächsten Abrechnungszeitraum",
    "In der Testphase ist das Treueprogramm enthalten",
  ]) {
    expect(text, phrase).toContain(phrase);
  }
  // There is no SMS code, and the plan is not called "Kette" for customers.
  expect(text).not.toMatch(/\bSMS\b/i);
  expect(text).not.toMatch(/Kette/);
});

test("the terms name the plans as they are sold and bill monthly only", async ({ page }) => {
  const text = await pageText(page, "/agb");
  expect(text).toContain(`Tarif (${PLAN_LIST.map((p) => p.name).join(", ")})`);
  expect(text).not.toMatch(/Kette|jährlich|Jahrestarif|Account deaktiviert/);
  expect(text).toContain("Die Abrechnung erfolgt monatlich im Voraus.");
  expect(text).toContain("jederzeit zum Ende des laufenden Abrechnungszeitraums kündigen");
  expect(text).toContain(`Paketen zu je ${RESERVATION_PACK.size} Reservierungen`);
});

test("home, features and support agree with the plans", async ({ page }) => {
  const home = await pageText(page, "/");
  for (const plan of PLAN_LIST) {
    expect(home).toContain(`${plan.priceEur} €`);
    expect(home).toContain(plan.restaurantLimit === 1 ? "1 Restaurant" : `${plan.restaurantLimit} Restaurants`);
  }
  expect(home).not.toMatch(/\bSMS\b/i);
  expect(home).toContain(`das Treueprogramm für ${LOYALTY_ADDON.priceEur} € im Monat`);

  const features = await pageText(page, "/features");
  expect(features).toContain(`danach als Add-on für ${LOYALTY_ADDON.priceEur} € im Monat`);
  expect(features).not.toMatch(/vollständige API|bis zur Kette/);

  const support = await pageText(page, "/support");
  expect(support).toContain("Priorisierter Support im Max-Tarif");
  expect(support).not.toMatch(/Kette|Account Manager|Enterprise/);
});
