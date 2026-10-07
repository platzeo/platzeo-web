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
// ("Geschäftsbedingungen", "Datenschutzerklärung") does not wrap at 390 px.
const TOO_WIDE_ON_PHONE: Record<string, string> = {
  "/agb": "TT-018",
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
