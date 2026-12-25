/**
 * The billing page of the admin (/admin/billing) in every billing state, the
 * notice in the admin shell, and who sees what. Every test runs at 1440, 820
 * and 390 px.
 *
 * The test server has no Stripe key, so every route that needs Stripe
 * answers 503 `stripe_not_configured`; the page must say so in German. Where
 * a test needs the answer Stripe would give (invoice preview, invoices), the
 * route is fulfilled in the browser and the test says so.
 */
import { eq } from "drizzle-orm";
import { billingPeriodFor, previousBillingPeriod } from "@/lib/billing/time";
import { db, schema } from "../helpers/db";
import { createUser } from "../helpers/fixtures";
import { berlinDate, billingWorld, inDays, ledger, member, orgRow } from "./billing-world";
import {
  expect,
  expectNoHorizontalOverflow,
  loginAs,
  test,
  type Page,
  type PageIssues,
} from "./fixtures";

const PAGE = "/admin/billing";

async function openBilling(page: Page, query = ""): Promise<void> {
  await page.goto(`${PAGE}${query}`);
  await expect(page.getByRole("heading", { name: "Abrechnung" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ihr Tarif" })).toBeVisible();
}

const section = (page: Page, id: string) => page.locator(`section#${id}`);

/**
 * With BILLING_SHOTS=<folder> every state is also saved as a full-page
 * screenshot per width, for looking at the page rather than asserting on it.
 */
async function evidence(page: Page, name: string): Promise<void> {
  const dir = process.env.BILLING_SHOTS;
  if (!dir) return;
  // Always after the overflow check: unrolling the page widens a phone's
  // layout viewport, and that outlasts the style.
  // The admin scrolls inside a column; let it grow so the shot shows all of it.
  const style = await page.addStyleTag({
    content: ".h-screen{height:auto!important;min-height:100vh}.overflow-y-auto{overflow:visible!important}",
  });
  await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png`, fullPage: true });
  await style.evaluate((el) => (el as HTMLStyleElement).remove());
}

/** Problems the page reported, without the refusals a test provokes on purpose. */
function unexpected(issues: PageIssues, expectedStatus: number[] = []): string[] {
  return issues.all().filter((line) => !expectedStatus.some((s) => line.includes(String(s))));
}

test("trial: end date, what happens then, and choosing a plan without Stripe", async ({ page, context, issues }) => {
  const trialEnd = inDays(6);
  const { owner } = await billingWorld({ billingStatus: "trialing", trialEndsAt: trialEnd });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan.getByText("Testphase", { exact: true })).toBeVisible();
  await expect(plan.getByText(`Testphase bis ${berlinDate(trialEnd)}`)).toBeVisible();
  await expect(plan).toContainText("Es wird nichts automatisch abgebucht");
  await expect(plan).toContainText("Ihre Daten bleiben erhalten");
  await expect(section(page, "usage")).toContainText("In der Testphase gibt es kein Limit.");
  await expect(section(page, "loyalty")).toContainText("In der Testphase enthalten");
  // Nothing to cancel, nothing to buy on top yet.
  await expect(section(page, "cancel")).toHaveCount(0);
  await expect(section(page, "packs")).toHaveCount(0);

  // The three plans with the numbers of lib/billing/plans.ts.
  const plans = section(page, "plans");
  await expect(plans.getByRole("heading", { name: "Tarif wählen" })).toBeVisible();
  await expect(plans).toContainText("8 € pro Monat inkl. USt.");
  await expect(plans).toContainText("200 Online-Reservierungen pro Monat, 2 Restaurants");
  await expect(plans).toContainText("unbegrenzt viele Online-Reservierungen, 3 Restaurants");

  await plans.getByRole("button", { name: "Pro buchen" }).click();
  await expect(plans).toContainText("Sie buchen Pro für 28 € pro Monat inkl. USt.,");
  await plans.getByLabel(/Treueprogramm dazubuchen/).check();
  await expect(plans).toContainText("Sie buchen Pro für 33 € pro Monat");
  await plans.getByRole("button", { name: "Weiter zur Zahlung" }).click();
  await expect(plans.getByRole("alert")).toHaveText(
    "Die Zahlungsabwicklung ist derzeit nicht verfügbar. Bitte versuchen Sie es später erneut.",
  );

  await expectNoHorizontalOverflow(page);
  await evidence(page, "trial");
  expect(unexpected(issues, [503])).toEqual([]);
});

test("active: plan and price, next charge, usage against the quota, cancel in two steps", { tag: "@phone" }, async ({ page, context, issues }) => {
  const renews = inDays(20);
  const { owner } = await billingWorld(
    { plan: "starter", currentPeriodEnd: renews, addonLoyalty: true },
    { usage: { used: 37 } },
  );
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan.getByText("Starter", { exact: true })).toBeVisible();
  await expect(plan).toContainText("13 € pro Monat inkl. USt., Treueprogramm inbegriffen");
  await expect(plan).toContainText(`Die nächste Abbuchung ist am ${berlinDate(renews)}.`);

  const usage = section(page, "usage");
  await expect(usage).toContainText("37 von 50 Online-Reservierungen im");
  await expect(usage).toContainText("Noch 13 frei.");
  await expect(usage.getByRole("img", { name: "37 von 50 Online-Reservierungen verbraucht" })).toBeVisible();
  await expect(usage).toContainText("Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nicht");

  await expect(section(page, "plans").getByText("Ihr Tarif", { exact: true })).toBeVisible();
  await expect(section(page, "loyalty")).toContainText("Gebucht");
  await expect(section(page, "restaurants")).toContainText("1 von 1 Restaurant im Tarif Starter.");

  // Cancelling asks once more and names the date.
  const cancel = section(page, "cancel");
  await cancel.getByRole("button", { name: "Abonnement kündigen" }).click();
  await expect(cancel).toContainText(`Ihr Abonnement endet am ${berlinDate(renews)}`);
  await cancel.getByRole("button", { name: `Zum ${berlinDate(renews)} kündigen` }).click();
  await expect(cancel.getByRole("alert")).toContainText("Die Zahlungsabwicklung ist derzeit nicht verfügbar");

  await expectNoHorizontalOverflow(page);
  await evidence(page, "active");
  expect(unexpected(issues, [503])).toEqual([]);
});

test("upgrade shows the prorated amount first, downgrade the date and the restaurants that stay (Stripe answers stubbed)", async ({ page, context, issues }) => {
  const renews = inDays(12);
  const { owner, restaurants, org } = await billingWorld({ plan: "pro", currentPeriodEnd: renews }, { restaurants: 2 });
  await loginAs(context, owner.email, owner.password);

  // What /api/billing/plan/preview answers with a Stripe key.
  const posted: unknown[] = [];
  await page.route("**/api/billing/plan/preview", async (route) => {
    const { plan } = route.request().postDataJSON() as { plan: string };
    const upgrade = plan === "kette";
    await route.fulfill({
      json: {
        kind: upgrade ? "upgrade" : "downgrade",
        from: "pro",
        to: plan,
        dueNowCents: upgrade ? 1290 : null,
        currency: "eur",
        nextAmountCents: upgrade ? 5800 : 800,
        effectiveAt: renews.toISOString(),
        restaurantCount: 2,
        restaurantLimit: upgrade ? 3 : 1,
      },
    });
  });
  await page.route("**/api/billing/plan", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posted.push(route.request().postDataJSON());
    await route.fulfill({ json: { kind: "upgrade", effectiveAt: null } });
  });

  await openBilling(page);
  const plans = section(page, "plans");
  await expect(plans.getByRole("heading", { name: "Tarif wechseln" })).toBeVisible();

  await plans.getByRole("button", { name: "Zu Max wechseln" }).click();
  await expect(plans).toContainText("Heute werden 12,90 € abgebucht, anteilig für den Rest des laufenden Abrechnungszeitraums.");
  await expect(plans).toContainText(`Ab ${berlinDate(renews)} kostet der Tarif 58 € pro Monat inkl. USt. Max gilt sofort`);
  await plans.getByRole("button", { name: "Abbrechen" }).click();

  await plans.getByRole("button", { name: "Zu Starter wechseln" }).click();
  await expect(plans).toContainText(`Starter gilt ab ${berlinDate(renews)}`);
  await expect(plans).toContainText("Bis dahin bleibt Pro mit allen Leistungen aktiv");
  await expect(plans).toContainText("Sie haben 2 Restaurants; die übrigen werden pausiert, nicht gelöscht");
  // The oldest restaurant is preselected; the owner picks the other one.
  await expect(plans.getByRole("radio", { name: restaurants[0].restaurant.name })).toBeChecked();
  await plans.getByRole("radio", { name: restaurants[1].restaurant.name }).check();
  await plans.getByRole("button", { name: "Wechsel vormerken" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Der Wechsel zu Starter ist vorgemerkt." })).toBeVisible();
  expect(posted).toEqual([{ plan: "starter", keepRestaurantIds: [restaurants[1].restaurant.id] }]);

  // Nothing was changed for real: the stub answered.
  expect((await orgRow(org.id)).plan).toBe("pro");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "downgrade-preview");
  expect(unexpected(issues)).toEqual([]);
});

test("pending downgrade: the owner chooses which restaurant stays online", async ({ page, context, issues }) => {
  const from = inDays(6);
  const { owner, restaurants, org } = await billingWorld(
    { plan: "pro", pendingPlan: "starter", pendingPlanFrom: from, currentPeriodEnd: from },
    { restaurants: 2 },
  );
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  await expect(section(page, "plans")).toContainText(
    `Der Wechsel zu Starter ist für den ${berlinDate(from)} vorgemerkt. Bis dahin bleibt Pro aktiv.`,
  );
  const list = section(page, "restaurants");
  await expect(list).toContainText("2 von 2 Restaurants im Tarif Pro.");
  await expect(list).toContainText(`Ab ${berlinDate(from)} gilt Starter mit 1 Restaurant.`);
  await expect(list).toContainText("Ohne Auswahl bleibt das älteste online.");
  await list.getByRole("radio", { name: restaurants[1].restaurant.name }).check();
  await list.getByRole("button", { name: "Auswahl speichern" }).click();
  await expect(list.getByRole("status")).toHaveText("Gespeichert");
  // This route needs no Stripe: the choice is stored.
  expect((await orgRow(org.id)).pendingKeepRestaurants).toEqual([restaurants[1].restaurant.id]);

  await expectNoHorizontalOverflow(page);
  await evidence(page, "pending-downgrade");
  expect(unexpected(issues)).toEqual([]);
});

test("past due: the date online booking pauses, on the page and in the notice", async ({ page, context, issues }) => {
  const since = inDays(-5);
  const { owner } = await billingWorld({ billingStatus: "past_due", pastDueSince: since });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan).toContainText("Zahlung fehlgeschlagen");
  await expect(plan).toContainText(`Bis zum ${berlinDate(inDays(9))} läuft alles weiter`);
  await expect(plan.getByRole("button", { name: "Zahlungsmittel prüfen" })).toBeVisible();
  // The page itself is the detail; the notice is for every other page.
  await expect(page.locator("[data-billing-notice]")).toHaveCount(0);

  await page.goto("/admin/settings");
  const notice = page.locator("[data-billing-notice]");
  await expect(notice).toHaveAttribute("data-billing-notice", "past_due");
  await expect(notice).toContainText(`wird die Online-Reservierung am ${berlinDate(inDays(9))} pausiert`);
  await expect(notice).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
  await evidence(page, "past-due-notice");
  await notice.getByRole("link", { name: "Zur Abrechnung" }).click();
  await expect(page).toHaveURL(/\/admin\/billing$/);
  expect(unexpected(issues)).toEqual([]);
});

test("paused after the trial: why, what guests see, and what staff without billing rights learn", async ({ page, context, browser, issues }) => {
  const ended = inDays(-3);
  const { owner, restaurants } = await billingWorld({ billingStatus: "trialing", trialEndsAt: ended });
  const host = await member(restaurants[0].restaurant.id, "host");
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan.getByText("Kein Tarif gebucht", { exact: true })).toBeVisible();
  await expect(plan).toContainText(`Pausiert seit ${berlinDate(ended)}`);
  await expect(plan).toContainText("Die Testphase ist abgelaufen");
  await expect(plan).toContainText("sehen stattdessen Ihre Telefonnummer");
  await expect(plan).toContainText("alle Daten bleiben erhalten");
  await expect(plan).toContainText(`noch bis ${berlinDate(inDays(4))} Reservierungen von Hand eintragen`);
  await expect(section(page, "plans").getByRole("button", { name: "Starter buchen" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await evidence(page, "paused");

  await page.goto("/admin/settings");
  await expect(page.locator("[data-billing-notice]")).toContainText("Die Testphase ist abgelaufen: Die Online-Reservierung ist pausiert.");
  expect(unexpected(issues)).toEqual([]);

  // A host sees one neutral line: no reason, no link, no billing page.
  const hostContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined, locale: "de-DE" });
  await loginAs(hostContext, host.email, host.password);
  const hostPage = await hostContext.newPage();
  await hostPage.goto("/admin/reservations");
  const hostNotice = hostPage.locator("[data-billing-notice]");
  await expect(hostNotice).toHaveText(
    "Die Online-Reservierung ist derzeit pausiert. Gäste sehen die Telefonnummer des Restaurants.",
  );
  await expect(hostNotice.getByRole("link")).toHaveCount(0);
  await expect(hostPage.getByRole("link", { name: "Abrechnung" })).toHaveCount(0);
  await expectNoHorizontalOverflow(hostPage);
  await hostContext.close();
});

test("cancelled to the period end: the date, and taking the cancellation back", async ({ page, context, issues }) => {
  const end = inDays(9);
  const { owner } = await billingWorld({ plan: "pro", cancelAtPeriodEnd: true, currentPeriodEnd: end });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan).toContainText(`Gekündigt zum ${berlinDate(end)}`);
  await expect(plan).toContainText("Bis dahin läuft alles wie gewohnt");
  await expect(section(page, "cancel")).toHaveCount(0);
  await expect(section(page, "plans")).toContainText("nehmen Sie zuerst die Kündigung zurück");
  await expect(section(page, "plans").getByRole("button")).toHaveCount(0);

  await plan.getByRole("button", { name: "Kündigung zurücknehmen" }).click();
  await expect(plan.getByRole("alert")).toContainText("Die Zahlungsabwicklung ist derzeit nicht verfügbar");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "cancelling");
  expect(unexpected(issues, [503])).toEqual([]);
});

test("ended subscription: data and pack credits are kept, a new plan can be booked", async ({ page, context, issues }) => {
  const ended = inDays(-10);
  const { owner, org } = await billingWorld({
    billingStatus: "cancelled",
    pausedAt: ended,
    pausedReason: "subscription_ended",
    stripeCustomerId: `cus_fixture_ended_${Date.now()}`,
  });
  await ledger(org.id, [{ delta: 50, reason: "purchase", daysAgo: 40 }, { delta: -30, reason: "consume", daysAgo: 20 }]);
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan).toContainText("Abonnement beendet");
  await expect(plan).toContainText(`am ${berlinDate(ended)} ausgelaufen`);
  await expect(plan).toContainText("auch von Hand nicht eingetragen");
  await expect(plan).toContainText("sofort wieder offen");
  await expect(section(page, "packs")).toContainText("Guthaben: 20 Reservierungen");
  await expect(section(page, "packs")).toContainText("Pakete können Sie kaufen, sobald ein Abonnement läuft.");
  await expect(section(page, "plans").getByRole("button", { name: "Starter buchen" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await evidence(page, "ended");
  expect(unexpected(issues)).toEqual([]);
});

test("exempt: no charge, no limit, nothing to buy but text messages", async ({ page, context, issues }) => {
  const { owner } = await billingWorld({ billingExempt: true, billingStatus: "trialing", trialEndsAt: inDays(-200) });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const plan = section(page, "plan");
  await expect(plan).toContainText("Kostenlos freigeschaltet");
  await expect(plan).toContainText("wird nicht pausiert");
  await expect(section(page, "usage")).toContainText("Ihr Konto hat kein Reservierungslimit.");
  await expect(section(page, "restaurants")).toContainText("ohne Limit");
  for (const id of ["plans", "packs", "payment", "cancel"]) await expect(section(page, id)).toHaveCount(0);
  // Texts cost money on every account.
  await expect(section(page, "sms").getByRole("button")).toHaveText("Weiter zur Zahlung");
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(1);

  await page.goto("/admin/settings");
  await expect(page.getByRole("heading", { name: "Einstellungen", level: 1 })).toBeVisible();
  await expect(page.locator("[data-billing-notice]")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await evidence(page, "exempt");
  expect(unexpected(issues)).toEqual([]);
});

test("quota used up: guests go on booking, and in the third month in a row it closes", async ({ page, context, issues }) => {
  const { owner, org } = await billingWorld({ plan: "starter" }, { usage: { used: 50, overage: 13 }, monthsOver: 1 });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const usage = section(page, "usage");
  await expect(usage).toContainText("63 von 50 Online-Reservierungen im");
  await expect(usage).toContainText("Das Monatskontingent reicht den zweiten Monat in Folge nicht: Ihre Gäste können weiter online reservieren");
  await expect(usage.getByRole("button", { name: "Höheren Tarif wählen" })).toBeVisible();
  // A pack can be bought: the selector offers 1 to 10 with their prices.
  const packs = section(page, "packs");
  await expect(packs.getByRole("combobox")).toContainText("3 Pakete: 150 Reservierungen, 30 €");
  await packs.getByRole("button", { name: "Weiter zur Zahlung" }).click();
  await expect(packs.getByRole("alert")).toContainText("Die Zahlungsabwicklung ist derzeit nicht verfügbar");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "over");

  await page.goto("/admin/settings");
  const notice = page.locator("[data-billing-notice]");
  await expect(notice).toHaveAttribute("data-billing-notice", "quota_over");
  await expect(notice.getByRole("link", { name: "Tarif wechseln" })).toHaveAttribute("href", "/admin/billing?plan=pro");

  // The month before those was above the limit as well: closed until the first.
  const twoMonthsAgo = previousBillingPeriod(previousBillingPeriod(billingPeriodFor()));
  await db.insert(schema.billingPeriods).values({ orgId: org.id, period: twoMonthsAgo, used: 50, overage: 1, quota: 50 });
  await openBilling(page);
  await expect(section(page, "usage")).toContainText("Die Online-Reservierung ist bis zum");
  await page.goto("/admin/settings");
  await expect(page.locator("[data-billing-notice]")).toHaveAttribute("data-billing-notice", "quota_stopped");
  expect(unexpected(issues, [503])).toEqual([]);
});

test("pack credits: balance, use this month and the ledger", async ({ page, context, issues }) => {
  const { owner, org } = await billingWorld({ plan: "starter" }, { usage: { used: 50, packUsed: 12 } });
  await ledger(org.id, [
    { delta: 50, reason: "purchase", daysAgo: 9 },
    ...Array.from({ length: 12 }, (_, i) => ({ delta: -1, reason: "consume", daysAgo: 8 - i * 0.5 })),
    { delta: 1, reason: "release", daysAgo: 1 },
    { delta: 5, reason: "admin", note: "Kulanz nach Störung", daysAgo: 0.5 },
  ]);
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  await expect(section(page, "usage")).toContainText("Paket-Guthaben ab (44 übrig)");
  const packs = section(page, "packs");
  await expect(packs).toContainText("Guthaben: 44 Reservierungen (12 in diesem Monat verbraucht)");
  const table = packs.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(7);
  await expect(table).toContainText("Anpassung durch Platzeo: Kulanz nach Störung");
  await expect(table).toContainText("Gutschrift nach Stornierung");
  await packs.getByRole("button", { name: "Alle 15 Einträge anzeigen" }).click();
  await expect(table.getByRole("row")).toHaveCount(16);
  await expect(table).toContainText("Paket gekauft");
  await expect(table.getByRole("row").last()).toContainText("+50");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "packs");

  await page.goto("/admin/settings");
  await expect(page.locator("[data-billing-notice]")).toHaveAttribute("data-billing-notice", "quota_100");
  expect(unexpected(issues)).toEqual([]);
});

test("a restaurant over the plan limit is named as offline", async ({ page, context, issues }) => {
  const { owner, restaurants } = await billingWorld({ plan: "starter" }, { restaurants: 2 });
  await db
    .update(schema.restaurants)
    .set({ overPlanLimit: true })
    .where(eq(schema.restaurants.id, restaurants[1].restaurant.id));
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);

  const list = section(page, "restaurants");
  await expect(list).toContainText("2 von 1 Restaurant im Tarif Starter.");
  await expect(list.getByRole("listitem").filter({ hasText: restaurants[1].restaurant.name })).toContainText(
    "Online-Reservierung pausiert, weil der Tarif nur 1 Restaurant umfasst",
  );
  await expect(list).toContainText("kommen mit einem höheren Tarif sofort zurück");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "over-limit");
  expect(unexpected(issues)).toEqual([]);
});

test("invoices: a clear message without Stripe, the list with it (Stripe answer stubbed)", async ({ page, context, issues }) => {
  const { owner } = await billingWorld({ plan: "pro" });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);
  await expect(section(page, "payment")).toContainText(
    "Rechnungen können gerade nicht abgerufen werden, weil die Zahlungsabwicklung nicht eingerichtet ist.",
  );
  await expect(page.getByRole("main")).toContainText("Die Zahlungsabwicklung ist in dieser Umgebung nicht eingerichtet.");
  await section(page, "payment").getByRole("button", { name: "Zahlungsmittel und Rechnungsadresse ändern" }).click();
  await expect(section(page, "payment").getByRole("alert")).toContainText("derzeit nicht verfügbar");

  // What /api/billing/invoices answers with a Stripe key.
  await page.route("**/api/billing/invoices", (route) =>
    route.fulfill({
      json: {
        available: true,
        hasCustomer: true,
        hasMore: true,
        invoices: [
          { id: "in_2", number: "PLZ-0002", createdAt: "2026-10-01T08:00:00.000Z", status: "open", totalCents: 2800, amountDueCents: 2800, currency: "eur", hostedUrl: "https://invoice.stripe.com/i/in_2", pdfUrl: "https://pay.stripe.com/invoice/in_2/pdf" },
          { id: "in_1", number: "PLZ-0001", createdAt: "2026-09-01T08:00:00.000Z", status: "paid", totalCents: 1290, amountDueCents: 0, currency: "eur", hostedUrl: "https://invoice.stripe.com/i/in_1", pdfUrl: "https://pay.stripe.com/invoice/in_1/pdf" },
        ],
      },
    }),
  );
  await openBilling(page);
  const table = section(page, "payment").getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(3);
  const open = table.getByRole("row").filter({ hasText: "PLZ-0002" });
  await expect(open).toContainText("01.10.2026");
  await expect(open).toContainText("28,00 €");
  await expect(open).toContainText("Offen");
  await expect(open.getByRole("link", { name: /Bezahlen/ })).toHaveAttribute("href", "https://invoice.stripe.com/i/in_2");
  const paid = table.getByRole("row").filter({ hasText: "PLZ-0001" });
  await expect(paid).toContainText("12,90 €");
  await expect(paid.getByRole("link", { name: /PDF/ })).toHaveAttribute("href", "https://pay.stripe.com/invoice/in_1/pdf");
  await expect(section(page, "payment")).toContainText("Ältere Rechnungen finden Sie im Kundenportal.");
  await expectNoHorizontalOverflow(page);
  await evidence(page, "invoices");
  expect(unexpected(issues, [503])).toEqual([]);
});

test("the return from checkout is answered, and the address is cleaned up", async ({ page, context, issues }) => {
  const { owner, org } = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(8) });
  await loginAs(context, owner.email, owner.password);

  await openBilling(page, "?checkout=cancelled");
  await expect(page.getByRole("status")).toHaveText("Der Bezahlvorgang wurde abgebrochen. Es wurde nichts gebucht.");
  await expect(page).toHaveURL(/\/admin\/billing$/);

  // Paid, but the subscription is not known here yet (no webhook, no key).
  await openBilling(page, "?checkout=success");
  await expect(page.getByRole("status")).toContainText("Die Zahlung wird noch verarbeitet");
  await expect(page).toHaveURL(/\/admin\/billing$/);
  // It becomes known a moment later (the webhook): the page looks again on
  // its own and says so.
  await db
    .update(schema.organisations)
    .set({
      billingStatus: "active",
      stripeCustomerId: `cus_fixture_return_${org.id.slice(0, 8)}`,
      stripeSubscriptionId: `sub_fixture_return_${org.id.slice(0, 8)}`,
      stripeSubscriptionStatus: "active",
      currentPeriodEnd: inDays(30),
    })
    .where(eq(schema.organisations.id, org.id));
  await expect(page.getByRole("status")).toHaveText("Vielen Dank. Ihr Tarif Starter ist aktiv.", { timeout: 20_000 });
  await expect(section(page, "plan")).toContainText("Die nächste Abbuchung ist am");

  await openBilling(page, "?pack=cancelled");
  await expect(page.getByRole("status")).toHaveText("Der Kauf wurde abgebrochen. Es wurde nichts berechnet.");
  await openBilling(page, "?pack=success");
  await expect(page.getByRole("status")).toContainText("Das Guthaben wird gutgeschrieben, sobald die Zahlung bestätigt ist.");
  await expectNoHorizontalOverflow(page);
  expect(unexpected(issues)).toEqual([]);
});

test("the return from checkout shows the plan once the subscription is known", async ({ page, context, issues }) => {
  const { owner } = await billingWorld({ plan: "pro" });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page, "?checkout=success");
  await expect(page.getByRole("status")).toHaveText("Vielen Dank. Ihr Tarif Pro ist aktiv.");
  expect(unexpected(issues)).toEqual([]);
});

test("a second subscription is refused with a sentence, not started", async ({ page, context, issues }) => {
  const { owner, org } = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(8) });
  await loginAs(context, owner.email, owner.password);
  await openBilling(page);
  // Meanwhile the subscription arrives (paid in another tab).
  await db
    .update(schema.organisations)
    .set({
      billingStatus: "active",
      stripeCustomerId: `cus_fixture_late_${org.id.slice(0, 8)}`,
      stripeSubscriptionId: `sub_fixture_late_${org.id.slice(0, 8)}`,
      stripeSubscriptionStatus: "active",
    })
    .where(eq(schema.organisations.id, org.id));

  const plans = section(page, "plans");
  await plans.getByRole("button", { name: "Starter buchen" }).click();
  await plans.getByRole("button", { name: "Weiter zur Zahlung" }).click();
  await expect(plans.getByRole("alert")).toHaveText(
    "Es besteht bereits ein Abonnement. Den Tarif können Sie hier auf der Seite wechseln.",
  );
  expect(unexpected(issues, [409])).toEqual([]);
});

test("accounting reads the page; a manager has neither the entry nor the page", async ({ page, context, browser, issues }) => {
  const { restaurants, org } = await billingWorld({ plan: "starter" }, { usage: { used: 12 } });
  const accountant = await member(restaurants[0].restaurant.id, "accountant");
  const manager = await member(restaurants[0].restaurant.id, "manager");
  await ledger(org.id, [{ delta: 50, reason: "purchase", daysAgo: 3 }]);

  await loginAs(context, accountant.email, accountant.password);
  await openBilling(page);
  await expect(page.getByRole("main")).toContainText("Sie sehen diese Seite nur lesend.");
  await expect(section(page, "plan")).toContainText("8 € pro Monat");
  await expect(section(page, "usage")).toContainText("12 von 50");
  await expect(section(page, "packs")).toContainText("Guthaben: 50 Reservierungen");
  await expect(section(page, "payment").getByRole("heading", { name: "Rechnungen", exact: true })).toBeVisible();
  // Not one control that changes anything.
  await expect(section(page, "cancel")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("combobox")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await evidence(page, "accountant");
  expect(unexpected(issues)).toEqual([]);

  const other = await browser.newContext({ viewport: page.viewportSize() ?? undefined, locale: "de-DE" });
  await loginAs(other, manager.email, manager.password);
  const managerPage = await other.newPage();
  await managerPage.goto(PAGE);
  await expect(managerPage.getByRole("heading", { name: "Kein Zugriff auf Abrechnung" })).toBeVisible();
  await expect(managerPage.getByRole("link", { name: "Abrechnung" })).toHaveCount(0);
  await expectNoHorizontalOverflow(managerPage);
  await other.close();
});

test("old links to the subscription tab of the settings arrive on the billing page", async ({ page, context }) => {
  const { owner } = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(8) });
  await loginAs(context, owner.email, owner.password);
  await page.goto("/admin/settings?upgrade=pro");
  await expect(page).toHaveURL(/\/admin\/billing/);
  await expect(section(page, "plans")).toContainText("Sie buchen Pro für 28 € pro Monat");
  // The settings no longer have a subscription tab.
  await page.goto("/admin/settings");
  await expect(page.getByRole("button", { name: "Mein Konto" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Abonnement" })).toHaveCount(0);
});

test("an organisation owner reaches the billing page through one of the restaurants", async ({ page, context, issues }) => {
  const { org, restaurants } = await billingWorld({ plan: "kette" }, { restaurants: 2 });
  const orgOwner = await createUser({ role: "org_owner", orgId: org.id });
  await loginAs(context, orgOwner.email, orgOwner.password);
  const res = await page.request.post("/api/admin/me/restaurant", { data: { restaurantId: restaurants[0].restaurant.id } });
  expect(res.status()).toBe(200);
  // The production build sets the selection cookie for .platzeo.de; hand it
  // to the browser for localhost, as the fixture does for the login cookies.
  for (const header of res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie")) {
    const [pair] = header.value.split(";");
    const at = pair.indexOf("=");
    await context.addCookies([
      { name: pair.slice(0, at), value: pair.slice(at + 1), domain: "localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" },
    ]);
  }
  await openBilling(page);
  await expect(section(page, "plan").getByText("Max", { exact: true })).toBeVisible();
  await expect(section(page, "usage")).toContainText("Der Tarif Max hat kein Limit.");
  await expect(section(page, "restaurants")).toContainText("2 von 3 Restaurants im Tarif Max.");
  await expect(section(page, "cancel").getByRole("button", { name: "Abonnement kündigen" })).toBeVisible();
  expect(unexpected(issues)).toEqual([]);
});

test("on a touch screen the pack count is a full finger high and stays inside a narrow phone (AO-33, S3CM-01)", { tag: ["@phone", "@no-desktop"] }, async ({
  page,
  context,
}) => {
  const { owner } = await billingWorld({ plan: "starter" });
  await loginAs(context, owner.email, owner.password);
  await page.setViewportSize({ width: 320, height: 640 });
  await openBilling(page);
  const count = section(page, "packs").getByLabel("Anzahl");
  await expect(count).toBeVisible();
  const box = (await count.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(43.5);
  expect(parseFloat(await count.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  expect(box.x + box.width, "the select ends inside the screen").toBeLessThanOrEqual(320);
});
