/**
 * The platform area for platform staff: the overview (/platform/overview)
 * and the billing page (/platform/billing) with the switches a platform admin
 * has over an organisation. Every test runs at 1440, 820 and 390 px.
 *
 * Browser tests share one database and run side by side, so nothing here
 * asserts a platform-wide total: each test looks for the rows of the
 * organisations it created. The exact numbers are checked in
 * tests/api/platform-overview.api.test.ts.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { createUser } from "../helpers/fixtures";
import { berlinDate, billingWorld, inDays, orgRow } from "./billing-world";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const main = (page: Page) => page.locator("main");
const section = (page: Page, id: string) => page.locator(`section#${id}`);
const orgRowOf = (page: Page, orgId: string) => page.locator(`#org-${orgId}`);
/** The confirmation dialog (components/ui/modal.tsx). */
const dialog = (page: Page) => page.locator(".fixed.inset-0");

async function asPlatform(context: Parameters<typeof loginAs>[0], role: "platform_admin" | "platform_support") {
  const user = await createUser({ role });
  await loginAs(context, user.email, user.password);
}

async function rename(orgId: string, name: string): Promise<string> {
  await db.update(schema.organisations).set({ name }).where(eq(schema.organisations.id, orgId));
  return name;
}

async function failedEvent(id: string, orgId: string): Promise<void> {
  await db.insert(schema.stripeEvents).values({
    id,
    // A type the webhook does not handle: a replay ends as "ignored".
    type: "billing_portal.session.created",
    objectId: `bps_${id}`,
    status: "failed",
    error: "Probe: Verarbeitung fehlgeschlagen",
    attempts: 2,
    processedAt: new Date(),
    payload: {
      id,
      object: "event",
      type: "billing_portal.session.created",
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: `bps_${id}`, metadata: { orgId } } },
    },
  });
}

/** Opens every list the overview cuts short ("Alle 36 anzeigen", "3 weitere … anzeigen"). */
async function showAll(page: Page): Promise<void> {
  const more = main(page).getByRole("button", { name: / anzeigen$/ });
  while ((await more.count()) > 0) await more.first().click();
}

const unique = () => Math.random().toString(36).slice(2, 8);

/**
 * With PLATFORM_SHOTS=<folder> the states a test walks through are also saved
 * as screenshots per width, for looking at the page rather than asserting on it.
 */
async function evidence(page: Page, name: string, fullPage = false): Promise<void> {
  const dir = process.env.PLATFORM_SHOTS;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png`, fullPage });
}

/** Berlin calendar day as YYYY-MM-DD, the value of a date input. */
const isoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d);

test("overview: every section shows the organisations behind its number", async ({ page, context, issues }) => {
  const id = unique();
  const paying = await billingWorld({ plan: "pro", addonLoyalty: true });
  const payingName = await rename(paying.org.id, `Zahlend ${id} GmbH`);
  await db
    .update(schema.restaurants)
    .set({ bookingPageActive: false })
    .where(eq(schema.restaurants.id, paying.restaurants[0].restaurant.id));
  const trial = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(3) });
  const trialName = await rename(trial.org.id, `Testphase ${id}`);
  const pastDue = await billingWorld({ billingStatus: "past_due", pastDueSince: inDays(-2) });
  const pastDueName = await rename(pastDue.org.id, `Zahlung offen ${id}`);
  const gone = await billingWorld({
    billingStatus: "cancelled",
    pausedAt: inDays(-1),
    pausedReason: "subscription_ended",
  });
  const goneName = await rename(gone.org.id, `Gekündigt ${id}`);
  const exempt = await billingWorld({ billingExempt: true });
  const exemptName = await rename(exempt.org.id, `Freigestellt ${id}`);
  const metered = await billingWorld({}, { usage: { used: 50, overage: 4 }, monthsOver: 1 });
  const meteredName = await rename(metered.org.id, `Überzogen ${id}`);

  await asPlatform(context, "platform_admin");
  await page.goto("/platform/overview");
  await expect(page.getByRole("heading", { name: "Übersicht", level: 1 })).toBeVisible();
  await expect(section(page, "umsatz")).toBeVisible();
  await showAll(page);

  // The key figures lead to the rows behind them: billing filters or a section further down.
  await expect(main(page).locator('dl a[href="/platform/billing?filter=paying"]')).toHaveText(/^\d[\d.]* €$/);
  for (const href of ["/platform/billing?filter=trialing", "#anmeldungen", "#abgaenge", "/platform/billing?filter=exempt"]) {
    await expect(main(page).locator(`dl a[href="${href}"]`)).toHaveText(/^\d+$/);
  }
  for (const id of ["zu-tun", "anmeldungen", "abgaenge", "nutzung", "restaurants"]) {
    await expect(section(page, id)).toBeVisible();
  }
  await expect(main(page)).not.toContainText("NaN");
  await expect(section(page, "umsatz")).toContainText("Reservierungspakete sind Einmalumsätze und kein Teil des MRR");

  // What needs a look: the trial about to end and the open payment.
  const todo = section(page, "zu-tun");
  await expect(todo.getByRole("row").filter({ hasText: trialName })).toContainText("in 3 Tagen");
  await expect(todo.getByRole("row").filter({ hasText: pastDueName })).toContainText("Zahlung offen seit");
  // A page the restaurant switched off itself is nothing to do for the platform.
  await expect(todo).not.toContainText(payingName);
  await expect(section(page, "anmeldungen")).toContainText(payingName);
  await expect(section(page, "abgaenge")).toContainText(goneName);
  await expect(section(page, "abgaenge")).toContainText("Abonnement beendet");

  const usage = section(page, "nutzung").getByRole("row").filter({ hasText: meteredName });
  await expect(usage).toContainText("54 von 50 · schon im Vormonat über dem Limit");
  await expect(usage.getByRole("img")).toBeVisible();
  await expect(section(page, "nutzung").getByRole("row").filter({ hasText: exemptName })).toContainText("nicht gezählt (freigestellt");

  const house = section(page, "restaurants").getByRole("row").filter({ hasText: payingName });
  await expect(house).toContainText("geschlossen: vom Restaurant abgeschaltet");

  // Charts: plain SVG, readable by focus as well as by hover.
  const signups = section(page, "anmeldungen").getByRole("group", { name: "Neue Organisationen pro Kalenderwoche" });
  await expect(signups).toBeVisible();
  await signups.locator("rect").last().focus();
  await expect(section(page, "anmeldungen")).toContainText(/KW \d+, ab \d{2}\.\d{2}\.\d{4}/);
  await expect(section(page, "abgaenge").getByRole("group", { name: "Abgänge pro Monat" })).toBeVisible();
  await expect(section(page, "abgaenge")).toContainText("Testphase ohne Abonnement beendet");

  await expectNoHorizontalOverflow(page);

  // A name leads to the organisation on the billing page, opened.
  await todo.getByRole("link", { name: trialName }).click();
  await expect(page).toHaveURL(new RegExp(`/platform/billing\\?org=${trial.org.id}`));
  await expect(orgRowOf(page, trial.org.id)).toContainText("Rechnungs-E-Mail");
  await expect(orgRowOf(page, trial.org.id)).toContainText("Testphase endet");
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("overview: a platform without data reads sensibly", async ({ page, context, issues }) => {
  await asPlatform(context, "platform_admin");
  // The shared test database is never empty, so the answer of an empty
  // platform (as the API test pins it down) is put in place of the real one.
  const weeks = Array.from({ length: 12 }, (_, i) => ({
    weekStart: `2026-0${1 + Math.floor(i / 4)}-0${1 + (i % 4)}`,
    isoWeek: i + 1,
    isoYear: 2026,
    count: 0,
  }));
  const months = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((month) => ({
    month,
    label: month,
    cancelled: 0,
    trialExpired: 0,
  }));
  const empty = {
    generatedAt: new Date().toISOString(),
    period: "2026-10-01",
    periodLabel: "Oktober 2026",
    totals: { organisations: 0, restaurants: 0 },
    mrr: { cents: 0, subscriptions: 0, planCents: 0, addonCents: 0, addonSubscriptions: 0, byPlan: [] },
    packs: { purchases: 0, credits: 0, packs: 0, cents: 0 },
    trials: { running: 0, windowDays: 14, endingSoon: [] },
    pastDue: [],
    signups: { total: 0, weeks, organisations: [] },
    churn: { months, rows: [] },
    usage: [],
    health: [],
    overLimit: [],
    failedEvents: [],
    exempt: [],
  };
  let answer: Record<string, unknown> = empty;
  await page.route("**/api/platform/overview", (route) => route.fulfill({ json: answer }));

  await page.goto("/platform/overview");
  await expect(page.getByRole("heading", { name: "Noch keine Organisationen" })).toBeVisible();
  await evidence(page, "empty-platform", true);
  await expect(main(page)).not.toContainText("NaN");
  await expect(main(page).locator("svg")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // Restaurants without any organisation or activity: sections in words, no empty axes.
  answer = {
    ...empty,
    totals: { organisations: 0, restaurants: 1 },
    health: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        name: "Gasthof Ohne Alles",
        slug: "ohne-alles",
        orgId: null,
        orgName: null,
        status: "setup",
        lastReservationAt: null,
        lastStaffLoginAt: null,
        lastDeviceSeenAt: null,
        booking: { open: true, reasons: [], pausedReason: null },
        overPlanLimit: false,
      },
    ],
  };
  await page.reload();
  await expect(main(page).locator('dl a[href="/platform/billing?filter=paying"]')).toHaveText("0 €");
  await expect(section(page, "umsatz")).toHaveCount(0);
  await expect(section(page, "zu-tun")).toContainText("Nichts offen");
  await expect(section(page, "anmeldungen")).toContainText("keine Organisation dazugekommen");
  await expect(section(page, "abgaenge")).toContainText("keine Kündigung");
  await expect(section(page, "restaurants")).toContainText("noch keine");
  await expect(section(page, "restaurants")).toContainText("noch nie");
  await evidence(page, "empty-one-restaurant", true);
  await expect(main(page).locator("svg")).toHaveCount(0);
  await expect(main(page)).not.toContainText("NaN");
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("billing: organisations with plan, status, date, add-on, credits, restaurants and MRR", async ({
  page,
  context,
  issues,
}) => {
  const id = unique();
  const paying = await billingWorld({ plan: "pro", addonLoyalty: true, packCredits: 0 }, { restaurants: 2 });
  const payingName = await rename(paying.org.id, `Liste Zahlend ${id}`);
  const trial = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(5) });
  const trialName = await rename(trial.org.id, `Liste Testphase ${id}`);
  const over = await billingWorld({ plan: "starter" }, { restaurants: 2 });
  const overName = await rename(over.org.id, `Liste Limit ${id}`);

  await asPlatform(context, "platform_admin");
  await page.goto("/platform/billing");
  await expect(page.getByRole("heading", { name: "Abrechnung", level: 1 })).toBeVisible();
  await expect(main(page)).toContainText("Reservierungspakete sind Einmalumsätze und nicht enthalten");

  const row = orgRowOf(page, paying.org.id);
  await expect(row).toContainText(payingName);
  await expect(row).toContainText("Pro");
  await expect(row).toContainText("Aktiv");
  await expect(row).toContainText(`Nächste Abbuchung ${berlinDate(paying.org.currentPeriodEnd!)}`);
  await expect(row).toContainText("gebucht");
  await expect(row).toContainText("2 von 2");
  await expect(row).toContainText("33 €");
  await expect(orgRowOf(page, over.org.id)).toContainText("2 von 1");
  await expect(orgRowOf(page, over.org.id)).toContainText("über dem Limit");
  await expect(orgRowOf(page, trial.org.id)).toContainText("Testphase");
  await expectNoHorizontalOverflow(page);

  // The filter narrows the list and lands in the address.
  await page.getByLabel("Anzeigen").selectOption("trialing");
  await expect(page).toHaveURL(/filter=trialing/);
  await expect(orgRowOf(page, trial.org.id)).toBeVisible();
  await expect(orgRowOf(page, paying.org.id)).toHaveCount(0);
  await page.getByLabel("Anzeigen").selectOption("paying");
  await expect(orgRowOf(page, paying.org.id)).toBeVisible();
  await expect(orgRowOf(page, trial.org.id)).toHaveCount(0);

  // Details: restaurants and usage of the organisation.
  await row.getByRole("button", { name: `Details zu ${payingName}` }).click();
  await expect(row).toContainText("Rechnungs-E-Mail");
  await expect(row).toContainText("2 von 2 im Tarif Pro");
  await expect(row.getByRole("link", { name: paying.restaurants[1].restaurant.name })).toBeVisible();
  await expect(row).toContainText("Noch keine Buchung auf dem Guthaben.");
  await expectNoHorizontalOverflow(page);
  expect(overName).toBeTruthy();
  expect(trialName).toBeTruthy();
  expect(issues.all()).toEqual([]);
});

test("billing: a platform admin exempts an organisation, sets the trial end, adjusts credits and replays an event", async ({
  page,
  context,
  issues,
}) => {
  const id = unique();
  const world = await billingWorld({ billingStatus: "trialing", trialEndsAt: inDays(4) });
  const name = await rename(world.org.id, `Schalter ${id}`);
  const eventId = `evt_e2e_${id}`;
  await failedEvent(eventId, world.org.id);

  await asPlatform(context, "platform_admin");
  await page.goto(`/platform/billing?org=${world.org.id}`);
  const row = orgRowOf(page, world.org.id);
  await expect(row.getByRole("heading", { name: "Verwalten" })).toBeVisible();
  await expect(row).toContainText("1 Stripe-Ereignis fehlgeschlagen");

  // Exempt: asks first, and "Abbrechen" changes nothing.
  await row.getByRole("button", { name: "Freistellen" }).click();
  await expect(dialog(page)).toContainText(`${name} wird von der Abrechnung freigestellt`);
  await evidence(page, "switch-1-exempt-confirm");
  await dialog(page).getByRole("button", { name: "Abbrechen" }).click();
  expect((await orgRow(world.org.id)).billingExempt).toBe(false);

  await row.getByRole("button", { name: "Freistellen" }).click();
  await dialog(page).getByRole("button", { name: "Freistellen" }).click();
  await expect(page.getByRole("status")).toHaveText(`${name} ist jetzt freigestellt.`);
  await expect(row).toContainText("Freigestellt");
  await evidence(page, "switch-2-exempt-on", true);
  expect((await orgRow(world.org.id)).billingExempt).toBe(true);
  // An exempt organisation has no trial to set.
  await expect(row.getByLabel("Testphase endet am")).toHaveCount(0);

  await row.getByRole("button", { name: "Freistellung aufheben" }).click();
  await expect(dialog(page)).toContainText("Es beginnt eine neue Testphase von 14 Tagen");
  await evidence(page, "switch-3-exempt-off-confirm");
  await dialog(page).getByRole("button", { name: "Freistellung aufheben" }).click();
  await expect(page.getByRole("status")).toHaveText(`Die Freistellung von ${name} ist aufgehoben.`);
  let stored = await orgRow(world.org.id);
  expect(stored.billingExempt).toBe(false);
  expect(stored.billingStatus).toBe("trialing");

  // Trial end: the chosen day, to the end of that day in Berlin.
  const until = inDays(20);
  const day = isoDay(until);
  await row.getByLabel("Testphase endet am").fill(day);
  await row.getByRole("button", { name: "Testphase festlegen" }).click();
  await expect(dialog(page)).toContainText(`endet dann am ${berlinDate(until)} um 23:59 Uhr`);
  await evidence(page, "switch-4-trial-confirm");
  await dialog(page).getByRole("button", { name: "Testphase festlegen" }).click();
  await expect(page.getByRole("status")).toContainText(`Die Testphase von ${name} endet am`);
  stored = await orgRow(world.org.id);
  expect(isoDay(stored.trialEndsAt!)).toBe(day);
  expect(isoDay(new Date(stored.trialEndsAt!.getTime() + 1))).not.toBe(day);

  // Credits: a reason is required, the dialog names old and new balance.
  await row.getByLabel("Guthaben ändern um").fill("50");
  await row.getByRole("button", { name: "Guthaben ändern" }).click();
  await expect(row.getByRole("alert")).toHaveText("Bitte geben Sie einen Grund an.");
  // The label says who reads the reason: the owner, in the credit ledger (PL-015).
  await row.getByLabel("Grund (die Inhaberin oder der Inhaber liest ihn im Verlauf des Guthabens)").fill("Kulanz nach Störung");
  await row.getByRole("button", { name: "Guthaben ändern" }).click();
  await expect(dialog(page)).toContainText("von 0 auf 50 Reservierungen (+50)");
  await expect(dialog(page)).toContainText("„Anpassung durch Platzeo: Kulanz nach Störung“");
  await evidence(page, "switch-5-credits-confirm");
  await dialog(page).getByRole("button", { name: "Guthaben ändern" }).click();
  await expect(page.getByRole("status")).toHaveText(`Das Paketguthaben von ${name} wurde geändert.`);
  await expect(row).toContainText("Manuelle Änderung: Kulanz nach Störung");
  await evidence(page, "switch-6-credits-changed", true);
  expect((await orgRow(world.org.id)).packCredits).toBe(50);
  const [entry] = await db.select().from(schema.creditLedger).where(eq(schema.creditLedger.orgId, world.org.id));
  expect(entry).toMatchObject({ delta: 50, reason: "admin", note: "Kulanz nach Störung", balanceAfter: 50 });
  await expectNoHorizontalOverflow(page);

  // Replay of the failed event, from the organisation's own details.
  await row.getByRole("button", { name: "Erneut verarbeiten" }).click();
  await expect(dialog(page)).toContainText("noch einmal verarbeitet");
  await evidence(page, "switch-7-replay-confirm");
  await dialog(page).getByRole("button", { name: "Jetzt verarbeiten" }).click();
  await expect(page.getByRole("status")).toContainText(`Ereignis ${eventId} wurde verarbeitet`);
  await expect(row).not.toContainText("Stripe-Ereignis fehlgeschlagen");
  const [event] = await db.select().from(schema.stripeEvents).where(eq(schema.stripeEvents.id, eventId));
  expect(event.status).toBe("ignored");
  expect(issues.all()).toEqual([]);
});

test("billing: platform support sees the data without the switches", async ({ page, context, issues }) => {
  const id = unique();
  const world = await billingWorld({ packCredits: 0 });
  const name = await rename(world.org.id, `Nur lesen ${id}`);
  const eventId = `evt_e2e_ro_${id}`;
  await failedEvent(eventId, world.org.id);

  await asPlatform(context, "platform_support");
  await page.goto(`/platform/billing?org=${world.org.id}`);
  const row = orgRowOf(page, world.org.id);
  await expect(row).toContainText(name);
  await expect(row).toContainText("Rechnungs-E-Mail");
  await expect(row).toContainText("Probe: Verarbeitung fehlgeschlagen");
  await expect(row.getByRole("heading", { name: "Verwalten" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Freistellen" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guthaben ändern" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Erneut verarbeiten" })).toHaveCount(0);
  await evidence(page, "support-read-only", true);
  await expect(section(page, "stripe-ereignisse")).toContainText(eventId);
  await expectNoHorizontalOverflow(page);

  await page.goto("/platform/overview");
  await expect(section(page, "zu-tun")).toBeVisible();
  await showAll(page);
  await expect(section(page, "zu-tun")).toContainText(eventId);
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);

  // The event is still failed: nobody replayed it.
  const [event] = await db.select().from(schema.stripeEvents).where(eq(schema.stripeEvents.id, eventId));
  expect(event.status).toBe("failed");
});
