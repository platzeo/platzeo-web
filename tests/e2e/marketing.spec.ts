import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, TRIAL_DAYS } from "@/lib/billing/plans";
import { LEGAL_TEXTS_DATE_LABEL } from "@/lib/legal-texts-date";
import { LOCAL_DEMO_SLUG as DEMO_SLUG } from "@/components/marketing/site";
import { TEST_HOST, TEST_ORIGIN } from "../helpers/env";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";

// Every project (desktop 1440 px, tablet 820 px, phone 390 px) opens each
// public page of the main site.

/** Pages inside the marketing shell: banner, navigation, content, footer. */
const SITE_PAGES = [
  "/",
  "/features",
  "/preise",
  "/integrationen",
  "/dokumentation",
  "/api-referenz",
  "/wordpress-plugin",
  "/support",
  "/ueber-uns",
  "/agb",
  "/datenschutz",
  "/impressum",
];

/** Forms and one-time links: one column, no site navigation. */
const ACCOUNT_PAGES = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password?token=abc",
  "/invite",
  // A team invitation and the confirmation of a changed login address: the
  // same shell, opened from a mail (finding LA-10).
  "/invite/team?token=abc",
  "/invite/email?token=abc",
];

/** Account pages that must not show up in a search result. */
const NOINDEX_PAGES = ["/login", "/forgot-password", "/reset-password", "/invite", "/invite/team", "/invite/email"];

const PAGES = [...SITE_PAGES, ...ACCOUNT_PAGES];

for (const path of PAGES) {
  // The legal pages used to scroll sideways on a phone (TT-018) and the
  // login page had no heading (TT-017).
  test(`${path} renders without errors, fits the screen and has one main heading`, async ({ page, issues }) => {
    const response = await page.goto(path);
    expect(response?.status(), `status of ${path}`).toBe(200);

    // Hydration finishes after load; give late console errors a moment.
    await page.waitForLoadState("load");
    await expect(page.locator("h1").first()).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(400);

    expect(await page.title()).not.toBe("");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    expect(issues.all()).toEqual([]);
    await expectNoHorizontalOverflow(page);
  });
}

test("the page that does not exist answers 404 with the site's own page", async ({ page }) => {
  const response = await page.goto("/diese-seite-gibt-es-nicht");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("Diese Seite gibt es nicht");
  // The way back names this site, not the production address: the page is
  // also shown on a restaurant's subdomain, so the link is absolute.
  await expect(page.getByRole("link", { name: "Zur Startseite" })).toHaveAttribute("href", `${TEST_ORIGIN}/`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expectNoHorizontalOverflow(page);
});

// ── The owner's design rules (DESIGN.md §7) ──────────────────────────
// What a machine can check of them: no caps labels, no numbering as
// decoration, no text pills, no gradient buttons, and headings that start
// on one of the three lines of the one content width.

interface DesignReport {
  uppercase: string[];
  numbering: string[];
  pills: string[];
  gradients: string[];
  offGrid: string[];
  smallTargets: string[];
}

async function designReport(page: Page, onGrid: boolean): Promise<DesignReport> {
  return page.evaluate((checkGrid) => {
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const ownText = (el: Element) =>
      Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
    const label = (el: Element) => `<${el.tagName.toLowerCase()}> "${(el.textContent ?? "").trim().slice(0, 50)}"`;

    const report: DesignReport = { uppercase: [], numbering: [], pills: [], gradients: [], offGrid: [], smallTargets: [] };
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      if (!visible(el) || el.closest("pre, code, script, style, noscript")) continue;
      const text = ownText(el);
      const style = getComputedStyle(el);
      if (text && style.textTransform === "uppercase") report.uppercase.push(label(el));
      if (/^0\d$/.test(text)) report.numbering.push(label(el));
      // A pill: text on a fully rounded background.
      const radius = parseFloat(style.borderTopLeftRadius);
      const box = el.getBoundingClientRect();
      const filled = style.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(style.borderTopWidth) > 0;
      if (text && filled && radius >= box.height / 2 - 1 && box.height < 40) report.pills.push(label(el));
      if (style.backgroundImage.includes("gradient") && el.matches("a, button, [role=button]")) {
        report.gradients.push(label(el));
      }
    }

    if (checkGrid) {
      // One content width of at most 1200px and three columns with a 2rem
      // gap: every heading starts on one of the three lines. Below the
      // desktop width sections stack, and a row of items may have two
      // columns instead of three.
      const main = document.querySelector("main")!;
      const width = main.clientWidth;
      const pad = width >= 768 ? 64 : 20;
      const content = Math.min(1200, width - 2 * pad);
      const gutter = (width - content) / 2;
      const column = (content - 64) / 3;
      const lines = [0, 1, 2].map((k) => gutter + k * (column + 32));
      if (width < 1024) lines.push(gutter + (content - 32) / 2 + 32);
      for (const heading of Array.from(document.querySelectorAll("main h1, main h2"))) {
        if (!visible(heading)) continue;
        const left = heading.getBoundingClientRect().left - main.getBoundingClientRect().left;
        if (!lines.some((line) => Math.abs(line - left) <= 1.5)) {
          report.offGrid.push(`${label(heading)} starts at ${Math.round(left)}px, lines are ${lines.map(Math.round).join(", ")}`);
        }
      }
    }

    // Things to tap need room on a phone.
    if (document.documentElement.clientWidth < 640) {
      for (const el of Array.from(document.querySelectorAll("a[href], button"))) {
        // Links inside a sentence are not counted.
        if (!visible(el) || el.closest("p, label")) continue;
        const box = el.getBoundingClientRect();
        // The skip link is one pixel until it has the focus.
        if (box.width <= 2 && box.height <= 2) continue;
        if (box.height < 43.5) report.smallTargets.push(`${label(el)} is ${Math.round(box.height)}px high`);
      }
    }
    return report;
  }, onGrid);
}

for (const path of PAGES) {
  test(`${path} follows the design rules for public pages`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    const report = await designReport(page, SITE_PAGES.includes(path));
    expect(report.uppercase, "caps labels").toEqual([]);
    expect(report.numbering, "numbering as decoration").toEqual([]);
    expect(report.pills, "text pills").toEqual([]);
    expect(report.gradients, "gradient buttons").toEqual([]);
    expect(report.offGrid, "headings off the three-column grid").toEqual([]);
    expect(report.smallTargets, "links and buttons under 44px on a phone").toEqual([]);
    // One primary action: wherever a page offers the trial, it says so in
    // the same words.
    const trialButtons = await page.locator('main a[href="/signup"]').allInnerTexts();
    for (const text of trialButtons) {
      expect(text.replace(/\s+/g, " ").trim()).toMatch(
        new RegExp(`^(${TRIAL_DAYS} Tage kostenlos testen|Noch kein Konto\\? ${TRIAL_DAYS} Tage kostenlos testen)$`),
      );
    }
  });
}

// ── Keyboard and screen reader ───────────────────────────────────────

// (The signup form puts the focus into its first field, so there the link
// sits before the focus and is reached with Shift+Tab.)
for (const path of SITE_PAGES) {
  test(`${path} starts with a link that skips to the content`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Zum Inhalt springen" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toBeFocused();
  });
}

test("the mobile menu keeps the focus, gives it back and unlocks the page", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the desktop width shows the navigation itself");
  await page.goto("/preise");
  const open = page.getByRole("button", { name: "Menü öffnen" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Menü" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Menü schließen" })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

  // Tab stays inside the dialog, forwards and backwards.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");

  // Rotating or widening to the desktop layout closes an open menu, so
  // the page behind it can be scrolled again.
  await open.click();
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

// ── Head data and links (the same at every width: checked once) ──────

function attribute(html: string, pattern: RegExp): string | null {
  return pattern.exec(html)?.[1]?.replace(/&amp;/g, "&") ?? null;
}

test("every public page has its own title and description, a canonical address and a share image", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "not a matter of width");
  const titles = new Map<string, string>();
  for (const path of [...SITE_PAGES, "/signup"]) {
    const html = await (await page.request.get(path)).text();
    const title = attribute(html, /<title>([^<]+)<\/title>/);
    const description = attribute(html, /<meta name="description" content="([^"]+)"/);
    expect(title, `title of ${path}`).toBeTruthy();
    expect(title, `title of ${path}`).not.toBe("platzeo.de");
    expect(titles.has(title!), `"${title}" is the title of ${titles.get(title!)} and ${path}`).toBe(false);
    titles.set(title!, path);
    expect(description?.length ?? 0, `description of ${path}`).toBeGreaterThan(50);
    expect(attribute(html, /<link rel="canonical" href="([^"]+)"/), `canonical of ${path}`).toBe(
      `${TEST_ORIGIN}${path === "/" ? "" : path}`,
    );
    expect(attribute(html, /<meta property="og:title" content="([^"]+)"/), `og:title of ${path}`).toBeTruthy();
    const image = attribute(html, /<meta property="og:image" content="([^"]+)"/);
    expect(image, `og:image of ${path}`).toMatch(new RegExp(`^${TEST_ORIGIN}/photos/share\\.jpg`));
    expect(html, `robots of ${path}`).not.toMatch(/<meta name="robots" content="[^"]*noindex/);
  }
  const share = await page.request.get("/photos/share.jpg");
  expect(share.status()).toBe(200);
  expect(share.headers()["content-type"]).toContain("image/jpeg");

  // Who runs the site, as structured data, on the home page only.
  const home = await (await page.request.get("/")).text();
  const jsonLd = attribute(home, /<script type="application\/ld\+json">([^<]+)<\/script>/);
  expect(JSON.parse(jsonLd ?? "{}")).toMatchObject({ "@type": "Organization", name: "platzeo.de", url: TEST_ORIGIN });
});

test("login, password and invitation pages ask search engines to leave them out", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "not a matter of width");
  for (const path of NOINDEX_PAGES) {
    const html = await (await page.request.get(path)).text();
    expect(html, path).toMatch(/<meta name="robots" content="[^"]*noindex/);
    expect(attribute(html, /<title>([^<]+)<\/title>/), `title of ${path}`).not.toBe("platzeo.de");
  }
});

test("no link on a public page is dead", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "not a matter of width");
  test.setTimeout(120_000);
  const internal = new Map<string, string>();
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    const links = await page.locator("a[href]").evaluateAll((anchors) =>
      anchors.map((a) => ({ raw: a.getAttribute("href") ?? "", href: (a as HTMLAnchorElement).href })),
    );
    for (const { raw, href } of links) {
      expect(raw, `a link on ${path} goes nowhere`).not.toMatch(/^#?$/);
      if (/^(mailto|tel):/.test(raw)) continue;
      const url = new URL(href);
      if (url.host === TEST_HOST) {
        internal.set(url.pathname + url.search + url.hash, path);
      } else if (url.host.endsWith(`.${TEST_HOST}`)) {
        // The only link to a restaurant is the demo. Its page is not in the
        // test database; tests/unit/marketing-site.test.ts checks the seed.
        expect(url.host, `link on ${path}`).toBe(`${DEMO_SLUG}.${TEST_HOST}`);
      } else {
        expect(url.protocol, `${href} on ${path}`).toBe("https:");
        // The EU closed its dispute platform in July 2025.
        expect(href, `link on ${path}`).not.toContain("ec.europa.eu/consumers/odr");
      }
    }
  }

  for (const [target, from] of internal) {
    const [pathAndQuery, hash] = target.split("#");
    // /admin sends a visitor without a session to the login.
    const response = await page.request.get(pathAndQuery);
    expect(response.status(), `${target}, linked from ${from}`).toBe(200);
    if (hash) {
      expect(await response.text(), `#${hash} on ${pathAndQuery}, linked from ${from}`).toContain(`id="${hash}"`);
    }
  }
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
    expect(text).toContain(`${plan.name} ${plan.priceEur} € pro Monat`);
    expect(text).toContain(plan.restaurantLimit === 1 ? "1 Restaurant" : `${plan.restaurantLimit} Restaurants`);
    expect(text).toContain(
      plan.reservationQuota == null
        ? "Unbegrenzte Online-Reservierungen"
        : `Bis zu ${plan.reservationQuota} Online-Reservierungen / Monat`,
    );
    await expect(page.locator(`button[data-plan="${plan.id}"]`)).toHaveText(`${plan.name} wählen`);
  }
  // One primary button, and the same words everywhere a price is named:
  // "8 €", never "€8" or "8€".
  await expect(page.locator("main").getByRole("link", { name: `${TRIAL_DAYS} Tage kostenlos testen` })).toHaveCount(1);
  expect(text).not.toMatch(/€\d|\d€/);
  expect(text).toContain(`${LOYALTY_ADDON.name} ${LOYALTY_ADDON.priceEur} € pro Monat zusätzlich zum Tarif`);
  expect(text).toContain(`${RESERVATION_PACK.priceEur} € pro ${RESERVATION_PACK.size} Reservierungen`);
  expect(text).toContain(`bis zu ${RESERVATION_PACK.maxQuantity} Pakete`);
});

// Owner's decisions of 2026-10-12: prices include VAT (M-024), Max answers
// within one working day and the others within three (BU-020), the offer
// for new restaurants is the founding-partner discount (W-020, M-019).
test("the pricing page names VAT, support times and the founding-partner discount", async ({ page }) => {
  const text = await pageText(page, "/preise");
  for (const plan of PLAN_LIST) {
    expect(text).toContain(`${plan.name} ${plan.priceEur} € pro Monat, inkl. 19 % USt.`);
  }
  expect(text).toContain(`${LOYALTY_ADDON.priceEur} € pro Monat zusätzlich zum Tarif, inkl. 19 % USt.`);
  expect(text).toContain(`${RESERVATION_PACK.priceEur} € pro ${RESERVATION_PACK.size} Reservierungen, inkl. 19 % USt.`);
  expect(text).toContain("Alle Preise sind Bruttopreise und enthalten 19 % Umsatzsteuer.");
  expect(text).toContain("Priorisierter Support: Antwort innerhalb eines Werktags");
  expect(text.match(/Support: Antwort innerhalb von drei Werktagen/g)).toHaveLength(PLAN_LIST.length - 1);
  // S3PR-03: 30 % off the plan for as long as the subscription runs.
  expect(text).toContain("zahlen 30 % weniger für ihren monatlichen Tarif, solange ihr Abonnement läuft");
  expect(text).toContain("Das Treueprogramm und Reservierungspakete sind davon ausgenommen.");
  expect(text).not.toMatch(/dauerhaft kostenlos|Beta-Tester|lebenslang|Nettopreis|zzgl\.|zuzüglich/i);
  await expect(page.locator("#gruendungspartner")).toBeVisible();
});

test("no page promises free use in a beta; the banner leads to the founding-partner offer", async ({ page }) => {
  for (const path of ["/", "/preise", "/features", "/support", "/ueber-uns"]) {
    const text = await pageText(page, path);
    expect(text, path).not.toMatch(/dauerhaft kostenlos|Beta-Tester|lebenslang|in der Beta/i);
  }
  const home = await pageText(page, "/");
  expect(home).toContain("Gründungspartner zahlen 30 % weniger.");
  expect(home).toContain("Alle Preise inkl. 19 % USt.");
  expect(home).toContain("priorisierter Support, Antwort innerhalb eines Werktags");
  await page.goto("/preise");
  const banner = page.getByRole("link", { name: /Jetzt Gründungspartner werden/ });
  await expect(banner).toHaveAttribute("href", /\/preise#gruendungspartner$/);
  await expect(banner).toContainText("Gründungspartner zahlen 30 % weniger für ihren Tarif, solange ihr Abonnement läuft.");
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
  // There is no SMS code, no Reserve with Google, and the plan is not
  // called "Kette" for customers.
  expect(text).not.toMatch(/\bSMS\b/i);
  expect(text).not.toMatch(/Kette|Reserve with Google|Coming Soon|Beliebteste/i);
});

test("the terms name the plans as they are sold and bill monthly only", async ({ page }) => {
  const text = await pageText(page, "/agb");
  expect(text).toContain(`Tarif (${PLAN_LIST.map((p) => p.name).join(", ")})`);
  expect(text).not.toMatch(/Kette|jährlich|Jahrestarif|Account deaktiviert/);
  expect(text).toContain("Die Abrechnung erfolgt monatlich im Voraus.");
  expect(text).toContain("jederzeit zum Ende des laufenden Abrechnungszeitraums kündigen");
  expect(text).toContain(`Paketen zu je ${RESERVATION_PACK.size} Reservierungen`);
});

test("the terms say prices include VAT, keep data until the customer asks and carry the shared date", async ({ page }) => {
  const text = await pageText(page, "/agb");
  expect(text).toContain("Alle Preise sind Bruttopreise in Euro und enthalten die gesetzliche Umsatzsteuer, derzeit 19 %.");
  expect(text).not.toMatch(/Nettopreise|zuzüglich/);
  // § 10 keeps only the pause of online booking (BU-003).
  expect(text).toContain("ist der Anbieter berechtigt, die Online-Reservierung des Kunden zu pausieren");
  expect(text).not.toMatch(/sperren|Sperrung/);
  // § 18 (BU-004).
  expect(text).toContain("Nach Vertragsende bleiben die Kundendaten gespeichert, bis der Kunde ihre Löschung verlangt.");
  expect(text).toContain("werden die Kundendaten innerhalb von 30 Tagen aus den produktiven Systemen gelöscht");
  expect(text).not.toContain("für einen Zeitraum von 30 Tagen");
  // "Stand" comes from lib/legal-texts-date.ts (BU-005, M-026).
  expect(text).toContain(`Stand: ${LEGAL_TEXTS_DATE_LABEL}`);
  expect(text).not.toContain("17. April 2026");
  const privacy = await pageText(page, "/datenschutz");
  expect(privacy).toContain(`Stand: ${LEGAL_TEXTS_DATE_LABEL}`);
  expect(privacy).not.toContain("17. April 2026");
  expect(privacy).toContain("bis Sie die Löschung verlangen");
});

test("home, features and support agree with the plans and with what is built", async ({ page }) => {
  const home = await pageText(page, "/");
  for (const plan of PLAN_LIST) {
    expect(home).toContain(`${plan.priceEur} €`);
    expect(home).toContain(plan.restaurantLimit === 1 ? "1 Restaurant" : `${plan.restaurantLimit} Restaurants`);
  }
  expect(home).not.toMatch(/\bSMS\b/i);
  expect(home).not.toMatch(/Custom Domain|eigene Domain|Reserve with Google|demnächst/i);
  expect(home).toContain(`das Treueprogramm für ${LOYALTY_ADDON.priceEur} € im Monat`);
  // "Demo ansehen" leads to the demo restaurant's own address.
  await expect(page.getByRole("link", { name: "Demo ansehen" })).toHaveAttribute(
    "href",
    `http://${DEMO_SLUG}.${TEST_HOST}`,
  );

  const features = await pageText(page, "/features");
  expect(features).toContain(`danach als Add-on für ${LOYALTY_ADDON.priceEur} € im Monat`);
  expect(features).not.toMatch(/vollständige API|bis zur Kette|Custom Domain/);

  const support = await pageText(page, "/support");
  expect(support).toContain("Priorisierter Support im Max-Tarif");
  expect(support).toContain("Antwort innerhalb von drei Werktagen, im Max-Tarif innerhalb eines Werktags.");
  expect(support).not.toContain("24 Stunden");
  expect(support).not.toMatch(/Kette|Account Manager|Enterprise|Live-Chat|Coming Soon/);
});

// ── Pages that say what is, not what is planned ──────────────────────

test("the old status address sends visitors to status.platzeo.de", async ({ page }) => {
  const res = await page.request.get("/status", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers()["location"]).toBe("https://status.platzeo.de/");
});

test("the privacy page describes what the product does with personal data", async ({ page }) => {
  const text = await pageText(page, "/datenschutz");
  for (const phrase of [
    "Treueprogramm und Wallet-Pässe",
    "Apple Push Notification service",
    "Google Wallet API",
    "Gäste-Konten",
    "Firebase Cloud Messaging",
    "Stripe Payments Europe",
    "Nutzungsstatistik der Buchungsseiten",
    "anonymisiert Gästedaten automatisch 36 Monate nach dem letzten Besuch",
    "12 Monate für Einträge zu Reservierungen",
    "24 Monate für Einträge zu Tischen, Einstellungen",
    "90 Tage für Anmeldungen und fehlgeschlagene Anmeldeversuche",
  ]) {
    expect(text, phrase).toContain(phrase);
  }
  // Features the old text described and the product does not have.
  expect(text).not.toMatch(/Bewertung|Anzahlung|Kontaktformular|Geolokalisierung/);
});

// The owner's approved wording on the legal pages (2026-10-14 and 2026-10-15).
test("the legal pages say Belohnung, link relatively and carry the approved sentences", async ({ page }) => {
  const terms = (await pageText(page, "/agb")).replace(/­/g, "");
  const privacy = (await pageText(page, "/datenschutz")).replace(/­/g, "");
  // S2FP-2
  expect(terms).not.toContain("Prämie");
  expect(privacy).not.toContain("Prämie");
  expect(terms).toContain("bereits verdiente Belohnungen können noch");
  // V2A-106
  for (const path of ["/agb", "/datenschutz", "/impressum"]) {
    await page.goto(path);
    expect(await page.locator('a[href^="https://www.platzeo.de"], a[href^="https://platzeo.de"]').count(), path).toBe(0);
  }
  // S3CI-03
  expect(privacy).toContain("Solange Sie diese Schaltfläche nicht wählen, erhält Google keine Daten Ihrer Karte.");
  expect(privacy).toContain("Die Ereignisse werden nach 13 Monaten automatisch gelöscht.");
  expect(privacy).toContain("Ausgenommen sind Gäste mit einem Gästekonto, solange das Konto besteht.");
  // S2SC-03, V2A-102
  expect(privacy).toContain("Nach der Anmeldung erhält die App vom Dienst Firebase Cloud Messaging von Google ein Push-Token für das Gerät, auch wenn Benachrichtigungen auf dem Gerät nicht erlaubt sind.");
  expect(privacy).not.toContain("Erlauben Sie Benachrichtigungen auf dem Gerät");
  expect(privacy).toContain("Auch das Formular zur Registrierung eines Restaurants speichert im SessionStorage einen Entwurf Ihrer Eingaben");
});

test("the Impressum names both partners, the person responsible and the branch", async ({ page }) => {
  const text = (await pageText(page, "/impressum")).replace(/­/g, "");
  expect(text).toContain("Vertreten durch die Gesellschafter Linus Rath und Leon Blume.");
  expect(text).toMatch(/Verantwortlich für den Inhalt nach § 18 Abs\. 2 MStV Linus Rath Weingärten 22, 31134 Hildesheim/);
  expect(text).toContain("nicht im Gesellschaftsregister eingetragen");
  expect(text).toContain("haben wir beantragt; sie ist uns noch nicht zugeteilt");
  expect(text).toContain("Am Dornbusch 23 23730 Altenkrempe");
  expect(text).toContain("Telefon: +49 5121 9570705");
});

// ── Signup: every refusal is shown, labels belong to their fields ────

async function fillPerson(page: Page): Promise<void> {
  await page.goto("/signup");
  await page.getByLabel("Vorname").fill("Maria");
  await page.getByLabel("Nachname").fill("Müller");
  await page.getByLabel("E-Mail-Adresse").fill("maria@platzeo-test.example");
  await page.getByLabel("Passwort").fill("Sicheres-Passwort-2026");
}

test("signup names the terms and the privacy notice before an account is created", async ({ page }) => {
  await page.goto("/signup");
  const note = page.getByText(/Mit der Registrierung akzeptieren Sie unsere AGB/);
  await expect(note).toBeVisible();
  await expect(note.getByRole("link", { name: "AGB" })).toHaveAttribute("href", "/agb");
  await expect(note.getByRole("link", { name: "Datenschutzerklärung" })).toHaveAttribute("href", "/datenschutz");
  // One screen: no steps, no booking settings.
  await expect(page.getByText(/Schritt \d von/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sofortbestätigung" })).toHaveCount(0);
});

test("signup refuses a reserved address at its field", async ({ page }) => {
  await fillPerson(page);
  // The name gives the address "preise", which belongs to the site.
  await page.getByLabel("Name des Restaurants").fill("Preise");
  await expect(page.getByText("preise.platzeo.de")).toBeVisible();
  await page.getByRole("button", { name: /Tage-Test starten/ }).click();
  const address = page.getByLabel("Adresse Ihrer Buchungsseite");
  await expect(address).toHaveValue("preise");
  await expect(page.getByRole("alert").filter({ hasText: "Diese Adresse ist reserviert" })).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");

  // Typing an address keeps it to what an address can be.
  await address.fill("Mühle Am See");
  await expect(address).toHaveValue("muehle-am-see");
  await expect(page.getByText("muehle-am-see.platzeo.de")).toBeVisible();
});

test("signup shows a refusal of the server next to the button", async ({ page }) => {
  await fillPerson(page);
  await page.getByLabel("Name des Restaurants").fill("Trattoria Testa");
  const submit = page.getByRole("button", { name: /Tage-Test starten/ });

  // The hourly limit. This used to leave the page as it was, without a word.
  await page.route("**/api/signup", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 429,
          json: { error: "rate_limited", message: "Zu viele Registrierungen. Bitte versuchen Sie es später erneut." },
        })
      : route.continue(),
  );
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Zu viele Registrierungen" })).toBeVisible();

  // A field the server refuses gets the focus.
  await page.unroute("**/api/signup");
  await page.route("**/api/signup", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 400,
          json: { error: "Validation failed", message: "Vorname ist zu lang", errors: { firstName: "Vorname ist zu lang" } },
        })
      : route.continue(),
  );
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Vorname ist zu lang" })).toBeVisible();
  await expect(page.getByLabel("Vorname")).toBeFocused();

  // A known address points to the login.
  await page.unroute("**/api/signup");
  await page.route("**/api/signup", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          json: {
            error: "email_taken",
            message: "Zu dieser E-Mail-Adresse gibt es bereits ein Konto. Bitte melden Sie sich an.",
            errors: { email: "Zu dieser E-Mail-Adresse gibt es bereits ein Konto." },
          },
        })
      : route.continue(),
  );
  await submit.click();
  await expect(page.getByLabel("E-Mail-Adresse")).toBeFocused();
  await expect(page.getByRole("link", { name: "Mit dieser Adresse anmelden" })).toHaveAttribute(
    "href",
    "/login?email=maria%40platzeo-test.example",
  );

  // An answer that is no JSON at all (a proxy's error page).
  await page.unroute("**/api/signup");
  await page.route("**/api/signup", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 502, body: "Bad Gateway" }) : route.continue(),
  );
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Die Registrierung ist fehlgeschlagen" })).toBeVisible();
});

test("Enter in a signup field sends the form and names what is missing", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Vorname").fill("Maria");
  await page.getByLabel("Nachname").fill("Müller");
  await page.getByLabel("E-Mail-Adresse").fill("maria@platzeo-test.example");
  await page.getByLabel("E-Mail-Adresse").press("Enter");
  await expect(page.getByLabel("Passwort")).toBeFocused();
  await expect(page.getByLabel("Passwort")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Name des Restaurants")).toHaveAttribute("aria-invalid", "true");
});

test("the login page says what it is and offers the ways on", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Passwort vergessen?" })).toHaveAttribute("href", "/forgot-password");
  await expect(page.getByRole("link", { name: /Noch kein Konto/ })).toHaveAttribute("href", "/signup");
  await expect(page.getByRole("link", { name: "platzeo Startseite" })).toHaveAttribute("href", "/");
  // An empty form names the fields that are missing, tied to them.
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByLabel("E-Mail")).toHaveAttribute("aria-invalid", "true");
});
