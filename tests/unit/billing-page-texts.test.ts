/**
 * What the billing page and the admin notice say: one sentence per billing
 * state, the order of urgency of the notice, and the German message for
 * every answer of the billing routes.
 */
import { describe, expect, it } from "vitest";
import {
  billingErrorMessage,
  billingNotice,
  formatAmount,
  formatDate,
  isOverview,
  ledgerDeltaText,
  ledgerReasonLabel,
  loyaltyText,
  monthlyTotalCents,
  stateText,
  usageText,
  type BillingOverviewPayload,
  type BillingSummaryPayload,
} from "@/lib/billing/page-texts";

const NOW = new Date("2026-10-08T10:00:00Z");

function overview(overrides: Partial<BillingOverviewPayload> = {}): BillingOverviewPayload {
  const base: BillingOverviewPayload = {
    status: "active",
    exempt: false,
    bookingPaused: false,
    pausedReason: null,
    trialEndsAt: null,
    pausesAt: null,
    access: { level: "full", staffCreate: true, staffCreateUntil: null },
    usage: {
      metered: true,
      phase: "plan",
      used: 12,
      quota: 50,
      resetAt: "2026-10-31T23:00:00.000Z",
      period: "2026-10-01",
      planLeft: 38,
      packCredits: 0,
      packUsed: 0,
      monthsOver: 0,
      graceLeft: 10,
      countedThisMonth: 12,
    },
    loyalty: { access: "frozen", booked: false, endsAt: null, endedAt: null, priceCents: 500 },
    organisation: { id: "o1", name: "Testwirtschaft GmbH", billingEmail: "rechnung@example.com" },
    foundingPartner: false,
    plan: { id: "starter", name: "Starter", priceCents: 800, reservationQuota: 50, restaurantLimit: 1 },
    pendingPlan: null,
    subscription: {
      exists: true,
      hasCustomer: true,
      currentPeriodEnd: "2026-10-22T10:00:00.000Z",
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      pausedAt: null,
    },
    restaurants: [{ id: "r1", name: "Testwirtschaft", slug: "testwirtschaft", overPlanLimit: false, keepOnDowngrade: false }],
    credits: { balance: 0, ledger: [] },
    sms: null,
    catalogue: { plans: [], pack: { size: 50, priceCents: 1000, maxQuantity: 10 } },
    paymentsAvailable: true,
    canManage: true,
  };
  return {
    ...base,
    ...overrides,
    usage: { ...base.usage, ...overrides.usage },
    subscription: { ...base.subscription, ...overrides.subscription },
    loyalty: { ...base.loyalty, ...overrides.loyalty },
  };
}

/** What a member without `billing.read` gets. */
function summary(o: BillingOverviewPayload): BillingSummaryPayload {
  return {
    status: o.status,
    exempt: o.exempt,
    bookingPaused: o.bookingPaused,
    pausedReason: o.pausedReason,
    trialEndsAt: o.trialEndsAt,
    pausesAt: o.pausesAt,
    access: o.access,
    usage: { metered: o.usage.metered, phase: o.usage.phase, used: o.usage.used, quota: o.usage.quota, monthsOver: o.usage.monthsOver, resetAt: o.usage.resetAt },
    loyalty: { access: o.loyalty.access },
    canManage: false,
  };
}

const trial = (trialEndsAt: string) =>
  overview({
    status: "trialing",
    trialEndsAt,
    usage: { metered: false, phase: "unmetered", used: 0, countedThisMonth: 2 } as BillingOverviewPayload["usage"],
    subscription: { exists: false, hasCustomer: false, currentPeriodEnd: null } as BillingOverviewPayload["subscription"],
  });
const paused = (reason: BillingOverviewPayload["pausedReason"], staffCreate = true) =>
  overview({
    status: "paused",
    bookingPaused: true,
    pausedReason: reason,
    access: { level: "paused", staffCreate, staffCreateUntil: "2026-10-12T21:59:59.999Z" },
    subscription: { exists: false, pausedAt: "2026-10-05T21:59:59.999Z" } as BillingOverviewPayload["subscription"],
    usage: { metered: false, phase: "unmetered" } as BillingOverviewPayload["usage"],
  });

describe("formatting", () => {
  it("writes dates in Berlin time, whatever the process time zone", () => {
    // 22:00 UTC on the 31st is already the 1st in Berlin (winter time).
    expect(formatDate("2026-10-31T23:00:00.000Z")).toBe("01.11.2026");
    expect(formatDate("2026-10-09T21:59:59.999Z")).toBe("09.10.2026");
    expect(formatDate(null)).toBe("");
    expect(formatDate("nonsense")).toBe("");
  });

  it("writes amounts with a comma and two digits", () => {
    expect(formatAmount(1290, "eur")).toBe("12,90 €");
    expect(formatAmount(0, "eur")).toBe("0,00 €");
    expect(formatAmount(500, "chf")).toBe("5,00 CHF");
  });

  it("tells the full overview from the summary", () => {
    const o = overview();
    expect(isOverview(o)).toBe(true);
    expect(isOverview(summary(o))).toBe(false);
  });
});

describe("the state in plain words", () => {
  it("names the end of the trial and what happens then", () => {
    const text = stateText(trial("2026-10-09T21:59:59.999Z"));
    expect(text.headline).toBe("Testphase bis 09.10.2026");
    expect(text.detail).toContain("kein Reservierungslimit");
    expect(text.detail).toContain("wird die Online-Reservierung pausiert");
    expect(text.detail).toContain("Ihre Daten bleiben erhalten");
    expect(text.tone).toBe("neutral");
  });

  it("names the next charge of an active subscription", () => {
    const text = stateText(overview());
    expect(text.headline).toBe("Aktiv");
    expect(text.detail).toBe("Die nächste Abbuchung ist am 22.10.2026.");
  });

  it("names both plans while a downgrade waits for the end of the paid period (S2SP-008)", () => {
    const text = stateText(overview({ pendingPlan: { id: "starter", from: "2026-10-22T08:00:00.000Z" } }));
    const current = overview().plan.name;
    expect(text.headline).toBe(`Aktiv: ${current} bis 22.10.2026, danach Starter`);
    expect(text.detail).toContain(`Bis zum 22.10.2026 gilt ${current}`);
    expect(text.detail).toContain("Die nächste Abbuchung am 22.10.2026 ist die für Starter (");
    expect(text.detail).toContain("Im Kundenportal und auf der nächsten Rechnung steht deshalb schon Starter.");
  });

  it("names the end date of a cancelled subscription that still runs", () => {
    const text = stateText(overview({ subscription: { cancelAtPeriodEnd: true } as BillingOverviewPayload["subscription"] }));
    expect(text.headline).toBe("Gekündigt zum 22.10.2026");
    expect(text.detail).toContain("Kündigung bis dahin zurücknehmen");
    expect(text.tone).toBe("warning");
  });

  it("names the date online booking pauses while a payment is open", () => {
    const text = stateText(
      overview({
        status: "past_due",
        pausesAt: "2026-10-17T08:00:00.000Z",
        subscription: { pastDueSince: "2026-10-03T08:00:00.000Z" } as BillingOverviewPayload["subscription"],
      }),
    );
    expect(text.headline).toBe("Zahlung fehlgeschlagen");
    expect(text.detail).toContain("vom 03.10.2026");
    expect(text.detail).toContain("Bis zum 17.10.2026 läuft alles weiter");
    expect(text.tone).toBe("critical");
  });

  it("says why it is paused, what guests see and how long staff can still enter reservations", () => {
    const expired = stateText(paused("trial_expired"));
    expect(expired.headline).toBe("Pausiert seit 05.10.2026");
    expect(expired.detail).toContain("Die Testphase ist abgelaufen");
    expect(expired.detail).toContain("sehen stattdessen Ihre Telefonnummer");
    expect(expired.detail).toContain("alle Daten bleiben erhalten");
    expect(expired.detail).toContain("noch bis 12.10.2026 Reservierungen von Hand eintragen");

    expect(stateText(paused("payment_failed")).detail).toContain("Die Zahlung ist seit 14 Tagen offen");
    expect(stateText(paused("trial_expired", false)).detail).toContain("auch von Hand nicht eingetragen");
  });

  it("says that an ended subscription keeps the data and can be restarted", () => {
    const text = stateText(
      overview({
        status: "cancelled",
        bookingPaused: true,
        pausedReason: "subscription_ended",
        access: { level: "paused", staffCreate: false, staffCreateUntil: "2026-10-05T10:00:00.000Z" },
        subscription: { exists: false, pausedAt: "2026-09-28T10:00:00.000Z" } as BillingOverviewPayload["subscription"],
      }),
    );
    expect(text.headline).toBe("Abonnement beendet");
    expect(text.detail).toContain("am 28.09.2026 ausgelaufen");
    expect(text.detail).toContain("sofort wieder offen");
  });

  it("says that an exempt account costs nothing and is never paused, whatever the status column says", () => {
    const text = stateText(overview({ exempt: true, status: "trialing", trialEndsAt: "2020-01-01T00:00:00.000Z" }));
    expect(text.headline).toBe("Kostenlos freigeschaltet");
    expect(text.detail).toContain("wird nicht pausiert");
  });

  it("adds the loyalty add-on to the monthly amount only while it keeps running", () => {
    expect(monthlyTotalCents(overview())).toBe(800);
    expect(monthlyTotalCents(overview({ loyalty: { booked: true } as BillingOverviewPayload["loyalty"] }))).toBe(1300);
    expect(
      monthlyTotalCents(overview({ loyalty: { booked: true, endsAt: "2026-10-22T10:00:00.000Z" } as BillingOverviewPayload["loyalty"] })),
    ).toBe(800);
  });
});

describe("usage of the month", () => {
  it("counts against the quota and names the reset date", () => {
    const text = usageText(overview());
    expect(text.headline).toBe("12 von 50 Online-Reservierungen im Oktober");
    expect(text.detail).toBe("Noch 38 frei. Am 01.11.2026 beginnt ein neues Kontingent.");
    expect(text.tone).toBe("neutral");
    expect(usageText(overview({ usage: { used: 40, planLeft: 10 } as BillingOverviewPayload["usage"] })).tone).toBe("warning");
  });

  it("explains pack credits and what a used-up quota means in the first, second and third month in a row", () => {
    const pack = usageText(overview({ usage: { phase: "pack", used: 50, planLeft: 0, packCredits: 38 } as BillingOverviewPayload["usage"] }));
    expect(pack.detail).toContain("Paket-Guthaben ab (38 übrig)");

    const usage = (values: Partial<BillingOverviewPayload["usage"]>) =>
      usageText(overview({ usage: { planLeft: 0, ...values } as BillingOverviewPayload["usage"] }));
    const first = usage({ phase: "over", used: 63 });
    expect(first).toMatchObject({ headline: "63 von 50 Online-Reservierungen im Oktober", tone: "warning" });
    expect(first.detail).toContain("Ihre Gäste können trotzdem weiter online reservieren");
    expect(first.detail).not.toContain("schließt");
    expect(usage({ phase: "over", used: 63, monthsOver: 1 }).detail).toContain("im November schließt die Online-Reservierung am Limit");
    expect(usage({ phase: "over", used: 63, monthsOver: 1, period: "2026-12-01" }).detail).toContain("im Januar schließt");
    expect(usage({ phase: "grace", used: 54, monthsOver: 2, graceLeft: 6 }).detail).toContain("Noch 6 Online-Reservierungen, dann");
    expect(usage({ phase: "stopped", used: 60, monthsOver: 2, graceLeft: 0 })).toMatchObject({
      detail: expect.stringContaining("Die Online-Reservierung ist bis zum 01.11.2026 geschlossen"),
      tone: "critical",
    });
  });

  it("shows the plain count where nothing is metered", () => {
    expect(usageText(trial("2026-10-20T21:59:59.999Z"))).toMatchObject({
      headline: "2 Online-Reservierungen im Oktober",
      detail: "In der Testphase gibt es kein Limit.",
    });
    const max = overview({
      plan: { id: "kette", name: "Max", priceCents: 5800, reservationQuota: null, restaurantLimit: 3 },
      usage: { metered: false, phase: "unmetered", quota: null, countedThisMonth: 58 } as BillingOverviewPayload["usage"],
    });
    expect(usageText(max)).toMatchObject({
      headline: "58 Online-Reservierungen im Oktober",
      detail: "Der Tarif Max hat kein Limit.",
    });
  });
});

describe("loyalty add-on", () => {
  it("covers trial, booked, ending, ended and never booked", () => {
    expect(loyaltyText(trial("2026-10-20T21:59:59.999Z")).headline).toBe("In der Testphase enthalten");
    expect(loyaltyText(overview({ loyalty: { booked: true } as BillingOverviewPayload["loyalty"] })).headline).toBe("Gebucht");
    const ending = loyaltyText(overview({ loyalty: { booked: true, endsAt: "2026-10-14T10:00:00.000Z" } as BillingOverviewPayload["loyalty"] }));
    expect(ending.headline).toBe("Läuft bis 14.10.2026");
    expect(ending.detail).toContain("noch 90 Tage eingelöst");
    const ended = loyaltyText(overview({ loyalty: { endedAt: "2026-09-18T10:00:00.000Z" } as BillingOverviewPayload["loyalty"] }), NOW);
    expect(ended.headline).toBe("Beendet am 18.09.2026");
    expect(ended.detail).toContain("noch bis 17.12.2026 eingelöst");
    expect(loyaltyText(overview()).headline).toBe("Nicht gebucht");
    expect(loyaltyText(overview({ exempt: true })).headline).toBe("Enthalten");
  });
});

describe("the notice in the admin shell", () => {
  const kind = (payload: BillingSummaryPayload | BillingOverviewPayload, restaurantId?: string) =>
    billingNotice(payload, { now: NOW, restaurantId })?.kind ?? null;

  it("stays silent when nothing needs attention", () => {
    expect(kind(overview())).toBeNull();
    expect(kind(trial("2026-10-20T21:59:59.999Z"))).toBeNull();
    expect(kind(overview({ exempt: true, status: "paused", bookingPaused: true }))).toBeNull();
    expect(kind(summary(overview()))).toBeNull();
  });

  it("announces the end of the trial from four days before", () => {
    expect(kind(trial("2026-10-13T21:59:59.999Z"))).toBeNull();
    const four = billingNotice(trial("2026-10-12T21:59:59.999Z"), { now: NOW });
    expect(four).toMatchObject({ kind: "trial_ending", tone: "warning", link: true });
    expect(four?.text).toContain("in 4 Tagen (12.10.2026)");
    expect(billingNotice(trial("2026-10-09T21:59:59.999Z"), { now: NOW })?.text).toContain("endet morgen");
    expect(billingNotice(trial("2026-10-08T21:59:59.999Z"), { now: NOW })?.text).toContain("endet heute");
  });

  it("warns at 80 %, at 100 %, above the limit and when booking has closed", () => {
    expect(kind(overview({ usage: { used: 39, planLeft: 11 } as BillingOverviewPayload["usage"] }))).toBeNull();
    expect(kind(overview({ usage: { used: 40, planLeft: 10 } as BillingOverviewPayload["usage"] }))).toBe("quota_80");
    expect(kind(overview({ usage: { phase: "pack", used: 50, planLeft: 0, packCredits: 38 } as BillingOverviewPayload["usage"] }))).toBe("quota_100");
    const over = overview({ usage: { phase: "over", used: 63, planLeft: 0 } as BillingOverviewPayload["usage"] });
    expect(billingNotice(over, { now: NOW })).toMatchObject({ kind: "quota_over", tone: "warning", upgradeTo: "pro" });
    // Accounting reads the page and cannot change the plan.
    expect(kind({ ...over, canManage: false })).toBeNull();
    const stopped = overview({ usage: { phase: "stopped", used: 60, planLeft: 0, monthsOver: 2, graceLeft: 0 } as BillingOverviewPayload["usage"] });
    expect(billingNotice(stopped, { now: NOW })).toMatchObject({ kind: "quota_stopped", tone: "critical", upgradeTo: "pro" });
    expect(billingNotice({ ...stopped, canManage: false }, { now: NOW })?.upgradeTo).toBeUndefined();
  });

  it("shows one line only, the most urgent case first", () => {
    // Paused beats everything.
    expect(kind({ ...paused("payment_failed"), usage: { ...overview().usage, used: 45 } })).toBe("paused");
    // A failed payment beats the quota.
    const pastDue = overview({
      status: "past_due",
      pausesAt: "2026-10-17T08:00:00.000Z",
      usage: { phase: "grace", used: 50, planLeft: 0, graceLeft: 6 } as BillingOverviewPayload["usage"],
    });
    const notice = billingNotice(pastDue, { now: NOW });
    expect(notice?.kind).toBe("past_due");
    expect(notice?.text).toContain("am 17.10.2026 pausiert");
  });

  it("tells the owner of a restaurant over the plan limit that this one is offline", () => {
    const o = overview({
      restaurants: [
        { id: "r1", name: "Gute Stube", slug: "gute-stube", overPlanLimit: false, keepOnDowngrade: false },
        { id: "r2", name: "Kleine Stube", slug: "kleine-stube", overPlanLimit: true, keepOnDowngrade: false },
      ],
    });
    expect(kind(o, "r1")).toBeNull();
    const notice = billingNotice(o, { now: NOW, restaurantId: "r2" });
    expect(notice?.kind).toBe("over_plan_limit");
    expect(notice?.text).toContain("Der Tarif Starter umfasst 1 Restaurant");
  });

  it("tells staff without billing rights only that online booking is closed, without a link", () => {
    const forStaff = billingNotice(summary(paused("payment_failed")), { now: NOW });
    expect(forStaff).toMatchObject({ kind: "paused", link: false });
    expect(forStaff?.text).toBe(
      "Die Online-Reservierung ist derzeit pausiert. Gäste sehen die Telefonnummer des Restaurants.",
    );
    // No reason, no amounts, no dates.
    expect(forStaff?.text).not.toMatch(/Zahlung|Testphase|Abonnement|Kontingent|\d/);

    const locked = billingNotice(summary(paused("trial_expired", false)), { now: NOW });
    expect(locked?.text).toContain("Neue Reservierungen können derzeit nicht eingetragen werden.");

    const stopped = summary(overview({ usage: { phase: "stopped", used: 50 } as BillingOverviewPayload["usage"] }));
    expect(billingNotice(stopped, { now: NOW })).toMatchObject({ kind: "quota_stopped", link: false });

    // Nothing about quota, trial or payment below that.
    expect(kind(summary(overview({ status: "past_due", pausesAt: "2026-10-17T08:00:00.000Z" })))).toBeNull();
    expect(kind(summary(overview({ usage: { phase: "over", used: 63 } as BillingOverviewPayload["usage"] })))).toBeNull();
    expect(kind(summary(trial("2026-10-09T21:59:59.999Z")))).toBeNull();
  });
});

describe("answers of the billing routes", () => {
  it("has a German sentence for every refusal the routes send", () => {
    const cases: Array<[number, unknown, RegExp]> = [
      [409, { code: "subscription_exists", error: "x" }, /besteht bereits ein Abonnement/],
      [409, { code: "billing_exempt" }, /kostenlos freigeschaltet/],
      [409, { code: "no_subscription" }, /kein aktives Abonnement/],
      [409, { code: "no_customer" }, /noch kein Zahlungskonto/],
      [409, { code: "plan_unlimited" }, /unbegrenzt viele Reservierungen/],
      [409, { code: "subscription_cancelling" }, /zuerst die Kündigung zurück/],
      [409, { code: "no_organisation" }, /keine Organisation zugeordnet/],
      [503, { code: "stripe_not_configured" }, /derzeit nicht verfügbar/],
      [402, { code: "payment_declined" }, /Zahlung wurde abgelehnt/],
      [502, { code: "stripe_error" }, /nicht angenommen/],
      [400, { code: "invalid_plan" }, /Tarif ist unbekannt/],
      [400, { code: "invalid_quantity" }, /1 bis 10 Pakete/],
      [403, { code: "FORBIDDEN", error: "Dafür fehlt Ihnen die Berechtigung." }, /nur die Inhaberin oder der Inhaber/],
      [403, { code: "TENANT_LOCKED" }, /gesperrt/],
      [403, { code: "NO_RESTAURANT" }, /kein Restaurant ausgewählt/],
      [401, { code: "UNAUTHENTICATED" }, /nicht mehr angemeldet/],
    ];
    for (const [status, body, expected] of cases) {
      expect(billingErrorMessage(status, body), JSON.stringify(body)).toMatch(expected);
    }
  });

  it("falls back on the status when the body says nothing useful", () => {
    expect(billingErrorMessage(403, null)).toMatch(/fehlt Ihnen die Berechtigung/);
    expect(billingErrorMessage(503, "<html>")).toMatch(/derzeit nicht verfügbar/);
    expect(billingErrorMessage(409, { error: "Eigener Hinweis des Servers." })).toBe("Eigener Hinweis des Servers.");
    expect(billingErrorMessage(500, { error: "Internal Server Error" })).toMatch(/konnte nicht verarbeitet werden/);
    // Never an English server message.
    expect(billingErrorMessage(403, { error: "Forbidden" })).not.toContain("Forbidden");
    expect(billingErrorMessage(400, { error: "Invalid JSON" })).not.toContain("Invalid");
  });
});

describe("credit ledger rows", () => {
  it("say why a refund or dispute on an empty balance took nothing back (S2LV-2)", () => {
    expect(ledgerReasonLabel("refund", 0)).toBe("Erstattung, Guthaben war bereits verbraucht");
    expect(ledgerReasonLabel("dispute", 0)).toBe("Rückbuchung, Guthaben war bereits verbraucht");
    expect(ledgerDeltaText(0)).toBe("0");
  });

  it("keep the plain label when credits were taken back", () => {
    expect(ledgerReasonLabel("refund", -5)).toBe("Erstattung");
    expect(ledgerReasonLabel("dispute", -5)).toBe("Rückbuchung");
    expect(ledgerReasonLabel("purchase", 10)).toBe("Paket gekauft");
    expect(ledgerDeltaText(-5)).toBe("−5");
    expect(ledgerDeltaText(10)).toBe("+10");
  });
});
