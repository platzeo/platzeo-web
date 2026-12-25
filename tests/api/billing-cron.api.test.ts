/**
 * The billing cron with a clock the test moves: every mail at its moment,
 * and each of them once however often the cron runs.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  billing,
  createMember,
  createOrg,
  createOrgRestaurant,
  createTrialOrg,
  notificationsOf,
  orgRow,
  setMonthsOver,
  setUsage,
  mailText,
} from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { createUser } from "../helpers/fixtures";
import { clearInbox, mailsTo, waitForMail } from "../helpers/mailpit";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const at = (base: Date, ms: number) => new Date(base.getTime() + ms);

/** Subjects an address received, oldest first. */
async function subjects(to: string): Promise<string[]> {
  return (await mailsTo(to)).map((m) => m.subject).reverse();
}

/** Run the hourly cron twice at the same moment; the second run must do nothing. */
async function runTwice(now: Date) {
  const first = await billing.cron.runBillingCron(now);
  const second = await billing.cron.runBillingCron(now);
  for (const [job, count] of Object.entries(second)) {
    expect(count, `second run, ${job}`).toBe(0);
  }
  return first;
}

beforeEach(async () => {
  // The cron walks through every organisation, so each test starts empty.
  await resetDb();
  await clearInbox();
});

describe("trial", () => {
  // Signed up on 08.10.2026 at 19:40 Berlin: the trial ends 22.10. 23:59:59.
  const signup = new Date("2026-10-08T17:40:00Z");

  it("reminds 4 days before, 1 day before and on the day, once each, then pauses", async () => {
    const trialEnd = billing.time.trialEndFor(signup);
    expect(trialEnd.toISOString()).toBe("2026-10-22T21:59:59.999Z");
    const org = await createTrialOrg(trialEnd);
    const { restaurant } = await createOrgRestaurant(org.id);
    const owner = await createMember(restaurant.id, "restaurant_owner");
    const manager = await createMember(restaurant.id, "manager");
    const orgOwner = await createUser({ role: "org_owner", orgId: org.id });

    // Days without a mail.
    for (const day of ["2026-10-09", "2026-10-17", "2026-10-19", "2026-10-20"]) {
      expect((await runTwice(new Date(`${day}T08:00:00Z`))).trialReminders, day).toBe(0);
    }
    expect((await runTwice(new Date("2026-10-18T08:00:00Z"))).trialReminders).toBe(1);
    // Several runs on the same day, hours apart.
    expect((await runTwice(new Date("2026-10-18T15:00:00Z"))).trialReminders).toBe(0);
    expect((await runTwice(new Date("2026-10-21T08:00:00Z"))).trialReminders).toBe(1);
    expect((await runTwice(new Date("2026-10-22T08:00:00Z"))).trialReminders).toBe(1);
    // 23:59 Berlin on the last day: still trialing.
    const lastMinute = await runTwice(new Date("2026-10-22T21:59:00Z"));
    expect(lastMinute).toMatchObject({ trialReminders: 0, trialsExpired: 0 });
    expect((await orgRow(org.id)).billingStatus).toBe("trialing");

    const expired = await runTwice(new Date("2026-10-22T22:00:00Z"));
    expect(expired.trialsExpired).toBe(1);
    const row = await orgRow(org.id);
    expect(row).toMatchObject({ billingStatus: "paused", pausedReason: "trial_expired" });
    expect(row.pausedAt?.getTime()).toBe(trialEnd.getTime());

    expect(await subjects(org.billingEmail)).toEqual([
      "Ihre Testphase bei platzeo endet in 4 Tagen",
      "Ihre Testphase bei platzeo endet morgen",
      "Ihre Testphase bei platzeo endet heute",
      "Ihre Testphase ist beendet – Online-Reservierung pausiert",
    ]);
    // Billing address and both owners, in one message; not the manager.
    const last = await waitForMail({ to: org.billingEmail, subject: "Ihre Testphase ist beendet" });
    expect([...last.to].sort()).toEqual([org.billingEmail, owner.email, orgOwner.email].sort());
    expect(await mailsTo(manager.email)).toEqual([]);
    expect(mailText(last)).toContain("22.10.2026");
    // Staff may still enter reservations for 7 days.
    expect(mailText(last)).toContain("29.10.2026");
    expect(last.links.some((l) => l.endsWith("/admin/billing"))).toBe(true);

    const four = (await mailsTo(org.billingEmail)).find((m) => m.subject.includes("in 4 Tagen"))!;
    expect(mailText(four)).toContain("22.10.2026 um 23:59 Uhr");
    expect(mailText(four)).toContain("Starter 8 €, Pro 28 €, Max 58 € pro Monat");
  });

  it("lets an ended trial run again and reminds of the new end once our plans can be bought", async () => {
    const trialEnd = billing.time.trialEndFor(signup);
    const org = await createTrialOrg(trialEnd, {
      billingStatus: "paused",
      pausedReason: "trial_expired",
      pausedAt: trialEnd,
    });
    vi.stubEnv("PLATZEO_TEST_BUILD", "");
    try {
      const waiting = await runTwice(new Date("2026-11-20T08:00:00Z"));
      expect(waiting).toMatchObject({ trialsResumed: 1, trialReminders: 0, trialsExpired: 0 });
      expect(await orgRow(org.id)).toMatchObject({ billingStatus: "trialing", pausedAt: null, pausedReason: null });

      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
      vi.stubEnv("BILLING_STARTS_ON", "2026-12-01");
      expect(await runTwice(new Date("2026-12-11T08:00:00Z"))).toMatchObject({ trialReminders: 1, trialsExpired: 0 });
      expect((await runTwice(new Date("2026-12-15T23:00:00Z"))).trialsExpired).toBe(1);
      expect(await subjects(org.billingEmail)).toEqual([
        "Ihre Testphase bei platzeo endet in 4 Tagen",
        "Ihre Testphase ist beendet – Online-Reservierung pausiert",
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves exempt and subscribed organisations alone", async () => {
    const past = new Date("2026-10-01T00:00:00Z");
    const exempt = await createOrg({ billingExempt: true, billingStatus: "trialing", trialEndsAt: past });
    const subscribed = await createOrg({ billingStatus: "active", trialEndsAt: past });
    const openEnded = await createOrg({ billingStatus: "trialing", trialEndsAt: null });
    const report = await runTwice(new Date("2026-10-22T08:00:00Z"));
    expect(report).toMatchObject({ trialReminders: 0, trialsExpired: 0 });
    for (const org of [exempt, subscribed, openEnded]) {
      expect((await orgRow(org.id)).billingStatus).toBe(org.billingStatus);
      expect(await mailsTo(org.billingEmail)).toEqual([]);
    }
  });
});

describe("failed payment", () => {
  it("mails on day 0, 3, 7 and 12 with the pause date, and pauses on day 14", async () => {
    const since = new Date("2026-10-01T08:00:00Z");
    const org = await createOrg({ billingStatus: "past_due", pastDueSince: since });

    const reminders: number[] = [];
    for (const day of [0, 1, 2, 3, 4, 6, 7, 8, 11, 12, 13]) {
      reminders.push((await runTwice(at(since, day * DAY_MS + HOUR_MS))).paymentReminders);
    }
    expect(reminders).toEqual([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    expect((await orgRow(org.id)).billingStatus).toBe("past_due");

    // One minute before day 14: still in service.
    expect((await runTwice(at(since, 14 * DAY_MS - 60_000))).pausedForPayment).toBe(0);
    const paused = await runTwice(at(since, 14 * DAY_MS));
    expect(paused.pausedForPayment).toBe(1);
    const row = await orgRow(org.id);
    expect(row).toMatchObject({ billingStatus: "paused", pausedReason: "payment_failed" });
    expect(row.pausedAt?.toISOString()).toBe("2026-10-15T08:00:00.000Z");

    const got = await subjects(org.billingEmail);
    expect(got).toEqual([
      "Zahlung fehlgeschlagen – bitte Zahlungsmittel prüfen",
      "Zahlung offen – Online-Reservierung pausiert am 15.10.2026",
      "Zahlung offen – Online-Reservierung pausiert am 15.10.2026",
      "Zahlung offen – Online-Reservierung pausiert am 15.10.2026",
      "Online-Reservierung pausiert – Zahlung offen",
    ]);
    const first = (await mailsTo(org.billingEmail)).at(-1)!;
    expect(mailText(first)).toContain("15.10.2026");
    expect((await notificationsOf(org.id)).map((n) => `${n.kind} ${n.dedupeKey}`).sort()).toEqual([
      "payment_failed 2026-10-01",
      "payment_paused 2026-10-01",
      "payment_reminder 2026-10-01:d12",
      "payment_reminder 2026-10-01:d3",
      "payment_reminder 2026-10-01:d7",
    ]);
  });

  it("sends only the newest reminder after the cron was down for days", async () => {
    const since = new Date("2026-10-01T08:00:00Z");
    const org = await createOrg({ billingStatus: "past_due", pastDueSince: since });
    expect((await runTwice(at(since, 8 * DAY_MS))).paymentReminders).toBe(1);
    expect(await subjects(org.billingEmail)).toEqual(["Zahlung offen – Online-Reservierung pausiert am 15.10.2026"]);
  });
});

describe("usage mails (safety net for the booking request)", () => {
  const now = new Date();

  it("sends what the booking request did not get out, once", async () => {
    const eighty = await createOrg({ plan: "starter" });
    await setUsage(eighty.id, { used: 44 });
    const full = await createOrg({ plan: "starter" });
    await setUsage(full.id, { used: 50 });
    const packsEmpty = await createOrg({ plan: "starter" });
    await setUsage(packsEmpty.id, { used: 50, packUsed: 50, overage: 3 });
    const stopped = await createOrg({ plan: "pro" });
    await setMonthsOver(stopped.id, 2, 200);
    await setUsage(stopped.id, { used: 200, overage: 40 });
    const fine = await createOrg({ plan: "starter" });
    await setUsage(fine.id, { used: 39 });
    const max = await createOrg({ plan: "kette" });
    await setUsage(max.id, { used: 5000 });
    const withCredits = await createOrg({ plan: "starter", packCredits: 20 });
    await setUsage(withCredits.id, { used: 50, overage: 10 });

    const report = await runTwice(now);
    expect(report.quotaMails).toBe(1 + 1 + 2 + 1 + 0 + 0 + 1);

    expect((await subjects(eighty.billingEmail)).map((s) => s.slice(0, 4))).toEqual(["80 %"]);
    expect((await subjects(full.billingEmail)).map((s) => s.slice(0, 20))).toEqual(["Ihr Monatskontingent"]);
    expect(await subjects(packsEmpty.billingEmail)).toContain("Ihr Guthaben an Reservierungen ist aufgebraucht");
    const stoppedSubjects = await subjects(stopped.billingEmail);
    expect(stoppedSubjects).toHaveLength(1);
    expect(stoppedSubjects[0]).toMatch(/^Online-Reservierung geschlossen bis/);
    expect(await mailsTo(fine.billingEmail)).toEqual([]);
    expect(await mailsTo(max.billingEmail)).toEqual([]);
    // Credits left: booking is not stopped, so no "stopped" mail.
    expect((await subjects(withCredits.billingEmail)).some((s) => s.startsWith("Online-Reservierung geschlossen"))).toBe(false);

    const stopMail = (await mailsTo(stopped.billingEmail)).find((m) => m.subject.startsWith("Online-Reservierung geschlossen"))!;
    expect(mailText(stopMail)).toContain("50 zusätzliche Reservierungen kosten einmalig 10 €");
  });
});

describe("scheduled downgrade and add-on end", () => {
  it("applies a due downgrade, keeps the oldest restaurant online without a choice, and mails once", async () => {
    const from = new Date("2026-11-01T00:00:00Z");
    const org = await createOrg({ plan: "kette", pendingPlan: "starter", pendingPlanFrom: from });
    const oldest = await createOrgRestaurant(org.id, { name: "Erstes Haus", createdAt: new Date("2026-01-01T00:00:00Z") });
    const second = await createOrgRestaurant(org.id, { name: "Zweites Haus", createdAt: new Date("2026-02-01T00:00:00Z") });
    const third = await createOrgRestaurant(org.id, { name: "Drittes Haus", createdAt: new Date("2026-03-01T00:00:00Z") });

    expect((await runTwice(at(from, -1000))).downgradesApplied).toBe(0);
    expect((await runTwice(from)).downgradesApplied).toBe(1);
    expect(await orgRow(org.id)).toMatchObject({ plan: "starter", pendingPlan: null, pendingPlanFrom: null });

    const rows = await db.select().from(schema.restaurants).where(eq(schema.restaurants.orgId, org.id));
    const over = Object.fromEntries(rows.map((r) => [r.id, r.overPlanLimit]));
    expect(over).toEqual({ [oldest.restaurant.id]: false, [second.restaurant.id]: true, [third.restaurant.id]: true });

    const mail = await waitForMail({ to: org.billingEmail, subject: "Ihr Tarif wurde geändert: Starter" });
    expect(mailText(mail)).toContain("Zweites Haus, Drittes Haus");
    expect(mailText(mail)).not.toContain("Erstes Haus");
    expect(await subjects(org.billingEmail)).toHaveLength(1);
  });

  it("freezes the loyalty add-on at its end date and names the last day for redeeming", async () => {
    const end = new Date("2026-11-01T00:00:00Z");
    const org = await createOrg({ addonLoyalty: true, addonLoyaltyEndedAt: end });
    const running = await createOrg({ addonLoyalty: true });

    expect((await runTwice(at(end, -1000))).addonsEnded).toBe(0);
    expect((await runTwice(end)).addonsEnded).toBe(1);
    const row = await orgRow(org.id);
    expect(row.addonLoyalty).toBe(false);
    expect(row.addonLoyaltyEndedAt?.getTime()).toBe(end.getTime());
    expect((await orgRow(running.id)).addonLoyalty).toBe(true);

    const mail = await waitForMail({ to: org.billingEmail, subject: "Treueprogramm beendet" });
    // 90 days after 01.11.2026.
    expect(mailText(mail)).toContain("30.01.2027");
    expect(await subjects(org.billingEmail)).toHaveLength(1);
    expect(await mailsTo(running.billingEmail)).toEqual([]);
  });
});

describe("nightly", () => {
  it("prunes old Stripe events and reports a balance that differs from its ledger", async () => {
    const now = new Date();
    await db.insert(schema.stripeEvents).values([
      { id: "evt_old", type: "invoice.paid", receivedAt: at(now, -91 * DAY_MS) },
      // Nobody has looked at it yet, and its payload is the only copy.
      { id: "evt_failed", type: "invoice.paid", status: "failed", receivedAt: at(now, -91 * DAY_MS) },
      { id: "evt_recent", type: "invoice.paid", receivedAt: at(now, -89 * DAY_MS) },
    ]);
    const clean = await createOrg();
    // A balance nobody booked.
    const broken = await createOrg({ packCredits: 7 });

    const report = await billing.cron.runBillingNightly(now, null);
    expect(report.eventsPruned).toBe(1);
    expect((await db.select().from(schema.stripeEvents)).map((e) => e.id).sort()).toEqual(["evt_failed", "evt_recent"]);
    expect(report.ledgerMismatches).toEqual([{ orgId: broken.id, balance: 7, ledger: 0 }]);
    expect(report.ledgerMismatches.some((m) => m.orgId === clean.id)).toBe(false);
    expect(report.reconciled).toBeNull();
  });
});
