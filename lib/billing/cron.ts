/**
 * Billing jobs for `GET /api/cron/billing`.
 *
 * Nothing here decides behaviour: `resolveBillingState` already treats an
 * ended trial or a payment 14 days overdue as paused the moment it happens.
 * The cron writes those transitions down, applies due downgrades to the
 * restaurants, and sends the mails. Every mail is claimed in
 * `billing_notifications` first, so overlapping runs send it once.
 *
 * Hourly: trials that run on again, trial reminders, trial expiry, payment
 * reminders and the day-14 pause, usage mails (safety net for the inline
 * check), due downgrades, ended add-ons, refunds and disputes that found no
 * purchase. Nightly: reconcile with Stripe (only with a key), ledger check,
 * pruning of the event log.
 */
import { and, eq, isNotNull, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { billingPeriods, organisations, stripeEvents } from "@/lib/db/schema";
import { reportError } from "@/lib/error-report";
import { change, recordEvent } from "@/lib/events";
import { recordBillingStateChanged, restaurantsOverLimit } from "@/lib/events/billing";
import { refreshSubscription } from "./checkout";
import { findLedgerMismatches } from "./credits";
import { applyRestaurantLimit } from "./gate";
import { sendBillingMail, sendQuotaMails } from "./notify";
import {
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PAST_DUE_REMINDER_DAYS,
  PLANS,
  QUOTA_WARNING_SHARE,
  STAFF_ENTRY_GRACE_DAYS,
  TRIAL_REMINDER_DAYS,
  isPlanId,
} from "./plans";
import { isMetered, loadUsages, quotaStatus, type QuotaMailKind } from "./quota";
import { resolveBillingState } from "./state";
import { effectiveTrialEnd } from "./trial";
import { logStatusChange, organisationStatusChange } from "./status-log";
import { downgradeAppliedEffect } from "./subscription";
import { addDays, berlinDate, berlinDaysBetween, billingPeriodFor, formatBerlinDate } from "./time";
import { recheckWaitingEvents, runEffect } from "./webhook";
import { loggable } from "@/lib/stripe-error";
import { comparePayments } from "@/lib/payments/compare";
import { recheckWaitingPaymentEvents } from "@/lib/payments/webhook";
import { removeUnconfirmedSignups } from "@/lib/organisation/unconfirmed-signups";

const DAY_MS = 86_400_000;

export interface BillingCronReport {
  trialReminders: number;
  trialsExpired: number;
  /** Paused by the end of a trial that runs on after all (lib/billing/trial.ts). */
  trialsResumed: number;
  paymentReminders: number;
  pausedForPayment: number;
  quotaMails: number;
  downgradesApplied: number;
  addonsEnded: number;
  /** Refunds and disputes that found no purchase in a day, now on the platform's billing page. */
  unmatchedPayments: number;
}

const sent = (result: string) => (result === "sent" ? 1 : 0);

/** Mails 4 days before, 1 day before and on the day the trial ends (decision B7). */
async function trialReminders(now: Date): Promise<number> {
  const rows = await db
    .select({ id: organisations.id, trialEndsAt: organisations.trialEndsAt })
    .from(organisations)
    .where(
      and(
        eq(organisations.billingStatus, "trialing"),
        eq(organisations.billingExempt, false),
        isNotNull(organisations.trialEndsAt),
      ),
    );
  let count = 0;
  for (const org of rows) {
    const end = effectiveTrialEnd(org.trialEndsAt);
    if (!end || end.getTime() <= now.getTime()) continue;
    const daysLeft = berlinDaysBetween(now, end);
    if (!(TRIAL_REMINDER_DAYS as readonly number[]).includes(daysLeft)) continue;
    const kind = `trial_ending_${daysLeft}` as "trial_ending_4" | "trial_ending_1" | "trial_ending_0";
    count += sent(
      await sendBillingMail(org.id, kind, berlinDate(end), { date: formatBerlinDate(end) }),
    );
  }
  return count;
}

/** Paused by the end of its trial, and that end does not count (any more): it runs again. */
async function resumeTrials(now: Date): Promise<number> {
  const paused = await db
    .select({ id: organisations.id })
    .from(organisations)
    .where(
      and(
        eq(organisations.billingStatus, "paused"),
        eq(organisations.pausedReason, "trial_expired"),
        eq(organisations.billingExempt, false),
      ),
    );
  let count = 0;
  for (const { id } of paused) {
    const resumed = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organisations).where(eq(organisations.id, id)).for("update");
      if (!org || org.billingStatus !== "paused") return false;
      if (resolveBillingState(org, now).status !== "trialing") return false;
      const set = { billingStatus: "trialing" as const, pausedAt: null, pausedReason: null, updatedAt: now };
      await tx.update(organisations).set(set).where(eq(organisations.id, id));
      await logStatusChange(tx, organisationStatusChange("cron", id, org, set, now));
      // The end that applies on both sides: the stored one has passed.
      const before = { ...org, trialEndsAt: effectiveTrialEnd(org.trialEndsAt) };
      await recordBillingStateChanged(
        { system: "cron" },
        { organisation: org, before, after: { ...before, ...set } },
        tx,
      );
      return true;
    });
    if (resumed) count += 1;
  }
  return count;
}

/** Trial over without a subscription: paused, with a mail. */
async function expireTrials(now: Date): Promise<number> {
  const due = await db
    .select({ id: organisations.id })
    .from(organisations)
    .where(
      and(
        eq(organisations.billingStatus, "trialing"),
        eq(organisations.billingExempt, false),
        isNotNull(organisations.trialEndsAt),
        lte(organisations.trialEndsAt, now),
      ),
    );
  let count = 0;
  for (const { id } of due) {
    const end = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organisations).where(eq(organisations.id, id)).for("update");
      if (!org || org.billingStatus !== "trialing" || org.billingExempt) return null;
      const trialEnd = effectiveTrialEnd(org.trialEndsAt);
      if (!trialEnd || trialEnd.getTime() > now.getTime()) return null;
      await tx
        .update(organisations)
        .set({
          billingStatus: "paused",
          pausedAt: trialEnd,
          pausedReason: "trial_expired",
          updatedAt: now,
        })
        .where(eq(organisations.id, id));
      await logStatusChange(
        tx,
        organisationStatusChange("cron", id, org, { billingStatus: "paused", pausedReason: "trial_expired" }, trialEnd),
      );
      await recordBillingStateChanged(
        { system: "cron" },
        {
          organisation: org,
          before: org,
          after: { ...org, billingStatus: "paused", pausedReason: "trial_expired" },
        },
        tx,
      );
      return trialEnd;
    });
    if (!end) continue;
    count += 1;
    await sendBillingMail(id, "trial_expired", berlinDate(end), {
      date: formatBerlinDate(end),
      date2: formatBerlinDate(addDays(end, STAFF_ENTRY_GRACE_DAYS)),
    });
  }
  return count;
}

/** Payment reminders on day 0, 3, 7 and 12, the pause on day 14 (decision B9). */
async function pastDue(now: Date): Promise<{ reminders: number; paused: number }> {
  const rows = await db
    .select({ id: organisations.id })
    .from(organisations)
    .where(and(eq(organisations.billingStatus, "past_due"), eq(organisations.billingExempt, false)));
  let reminders = 0;
  let paused = 0;
  for (const { id } of rows) {
    const result = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organisations).where(eq(organisations.id, id)).for("update");
      if (!org || org.billingStatus !== "past_due") return null;
      const since = org.pastDueSince ?? now;
      const pausesAt = addDays(since, PAST_DUE_GRACE_DAYS);
      if (pausesAt.getTime() <= now.getTime()) {
        await tx
          .update(organisations)
          .set({
            billingStatus: "paused",
            pausedAt: pausesAt,
            pausedReason: "payment_failed",
            pastDueSince: since,
            updatedAt: now,
          })
          .where(eq(organisations.id, id));
        await logStatusChange(
          tx,
          organisationStatusChange("cron", id, org, { billingStatus: "paused", pausedReason: "payment_failed" }, pausesAt),
        );
        await recordBillingStateChanged(
          { system: "cron" },
          {
            organisation: org,
            before: org,
            after: { ...org, billingStatus: "paused", pausedReason: "payment_failed", pastDueSince: since },
          },
          tx,
        );
        return { since, pausesAt, pausedNow: true };
      }
      if (!org.pastDueSince) {
        await tx.update(organisations).set({ pastDueSince: since }).where(eq(organisations.id, id));
      }
      return { since, pausesAt, pausedNow: false };
    });
    if (!result) continue;
    const sinceKey = result.since.toISOString().slice(0, 10);
    if (result.pausedNow) {
      paused += 1;
      await sendBillingMail(id, "payment_paused", sinceKey, {
        date2: formatBerlinDate(addDays(result.pausesAt, STAFF_ENTRY_GRACE_DAYS)),
      });
      continue;
    }
    // The newest reminder day that has been reached; earlier ones are not
    // sent late on top of it.
    const days = Math.floor((now.getTime() - result.since.getTime()) / DAY_MS);
    const reached = [...PAST_DUE_REMINDER_DAYS].reverse().find((d) => days >= d);
    if (reached == null) continue;
    const ctx = { date: formatBerlinDate(result.pausesAt) };
    reminders += sent(
      reached === 0
        ? await sendBillingMail(id, "payment_failed", sinceKey, ctx)
        : await sendBillingMail(id, "payment_reminder", `${sinceKey}:d${reached}`, ctx),
    );
  }
  return { reminders, paused };
}

/** Usage mails of the running month that the booking request did not get out. */
async function quotaMails(now: Date): Promise<number> {
  const period = billingPeriodFor(now);
  const rows = await db
    .select({ org: organisations, counter: billingPeriods })
    .from(billingPeriods)
    .innerJoin(organisations, eq(organisations.id, billingPeriods.orgId))
    .where(eq(billingPeriods.period, period));
  const usages = await loadUsages(rows.map((r) => r.org.id), period);
  let count = 0;
  for (const { org, counter } of rows) {
    const state = resolveBillingState(org, now);
    if (!isMetered(state)) continue;
    const q = quotaStatus(state, usages.get(org.id) ?? null);
    const quota = q.quota ?? 0;
    const kinds: QuotaMailKind[] = [];
    if (q.phase === "stopped") kinds.push("quota_stopped");
    else if (q.used >= quota) {
      kinds.push("quota_100");
      if (q.packCredits === 0 && counter.packUsed > 0) kinds.push("quota_packs_empty");
    } else if (q.used >= Math.ceil(quota * QUOTA_WARNING_SHARE)) kinds.push("quota_80");
    if (kinds.length === 0) continue;
    count += await sendQuotaMails(org.id, period, kinds);
  }
  return count;
}

/** A scheduled downgrade whose date has passed: new plan, surplus restaurants offline (B12). */
async function applyDowngrades(now: Date): Promise<number> {
  const due = await db
    .select({ id: organisations.id })
    .from(organisations)
    .where(and(isNotNull(organisations.pendingPlan), lte(organisations.pendingPlanFrom, now)));
  let count = 0;
  for (const { id } of due) {
    const effect = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organisations).where(eq(organisations.id, id)).for("update");
      if (!org?.pendingPlan || !org.pendingPlanFrom) return null;
      if (org.pendingPlanFrom.getTime() > now.getTime() || !isPlanId(org.pendingPlan)) return null;
      const plan = org.pendingPlan;
      await tx
        .update(organisations)
        .set({
          plan,
          pendingPlan: null,
          pendingPlanFrom: null,
          pendingKeepRestaurants: null,
          updatedAt: now,
        })
        .where(eq(organisations.id, id));
      const overBefore = await restaurantsOverLimit(tx, id);
      const overIds = await applyRestaurantLimit(
        tx,
        id,
        org.billingExempt ? null : PLANS[plan].restaurantLimit,
        org.pendingKeepRestaurants ?? [],
      );
      await recordBillingStateChanged(
        { system: "cron" },
        {
          organisation: org,
          before: org,
          after: { ...org, plan, pendingPlan: null, pendingPlanFrom: null },
          overLimit: { before: overBefore, after: await restaurantsOverLimit(tx, id) },
        },
        tx,
      );
      return downgradeAppliedEffect(tx, org, plan, overIds, org.pendingPlanFrom);
    });
    if (!effect) continue;
    count += 1;
    await runEffect(effect);
  }
  return count;
}

/** The loyalty add-on reached its end date: frozen, with a mail (B13). */
async function endAddons(now: Date): Promise<number> {
  const ended = await db
    .update(organisations)
    .set({ addonLoyalty: false, updatedAt: now })
    .where(
      and(
        eq(organisations.addonLoyalty, true),
        isNotNull(organisations.addonLoyaltyEndedAt),
        lte(organisations.addonLoyaltyEndedAt, now),
      ),
    )
    .returning({
      id: organisations.id,
      name: organisations.name,
      endedAt: organisations.addonLoyaltyEndedAt,
    });
  for (const org of ended) {
    const end = org.endedAt ?? now;
    await recordEvent(
      { system: "cron" },
      {
        action: "billing.state.changed",
        restaurantId: null,
        organisationId: org.id,
        entity: { type: "organisation", id: org.id, label: org.name },
        summary: "Treueprogramm-Zusatz beendet",
        changes: change("addonLoyalty", true, false),
      },
    );
    await sendBillingMail(org.id, "addon_ended", berlinDate(end), {
      date: formatBerlinDate(addDays(end, LOYALTY_REDEEM_GRACE_DAYS)),
    });
  }
  return ended.length;
}

/** The hourly jobs. `now` is a parameter so tests can move the clock. */
export async function runBillingCron(now: Date = new Date()): Promise<BillingCronReport> {
  const trialsResumed = await resumeTrials(now);
  const trialRemindersSent = await trialReminders(now);
  const trialsExpired = await expireTrials(now);
  const due = await pastDue(now);
  const quota = await quotaMails(now);
  const downgradesApplied = await applyDowngrades(now);
  const addonsEnded = await endAddons(now);
  const unmatchedPayments = (await recheckWaitingEvents(now)) + (await recheckWaitingPaymentEvents(now));
  return {
    trialReminders: trialRemindersSent,
    trialsExpired,
    trialsResumed,
    paymentReminders: due.reminders,
    pausedForPayment: due.paused,
    quotaMails: quota,
    downgradesApplied,
    addonsEnded,
    unmatchedPayments,
  };
}

export interface BillingNightlyReport {
  eventsPruned: number;
  ledgerMismatches: { orgId: string; balance: number; ledger: number }[];
  /** `null`: no Stripe key, reconcile skipped. */
  reconciled: number | null;
  reconcileErrors: number;
  /** Signups that never confirmed their address (lib/organisation/unconfirmed-signups.ts). */
  unconfirmedSignupsRemoved: number;
  /** The daily comparison of guests' payments with Stripe (lib/payments/compare.ts). */
  payments: { accounts: number; differences: number };
}

/** Stripe events are kept this long, unresolved ones until somebody has dealt with them. */
export const STRIPE_EVENT_RETENTION_DAYS = 90;

/**
 * The nightly jobs. `stripe` is passed in by the route when a key is
 * configured; without it the reconcile is skipped.
 */
export async function runBillingNightly(
  now: Date = new Date(),
  stripe: Stripe | null = null,
): Promise<BillingNightlyReport> {
  const pruned = await db
    .delete(stripeEvents)
    .where(
      and(
        lt(stripeEvents.receivedAt, addDays(now, -STRIPE_EVENT_RETENTION_DAYS)),
        // Not dealt with yet, and the row has the only copy of the payload.
        notInArray(stripeEvents.status, ["waiting", "failed"]),
      ),
    )
    .returning({ id: stripeEvents.id });

  const ledgerMismatches = await findLedgerMismatches();
  if (ledgerMismatches.length > 0) {
    console.error("[billing] pack-credit balance differs from its ledger:", ledgerMismatches);
    reportError(new Error("credits differ from their ledger"), { source: "billing" });
  }

  let reconciled: number | null = null;
  let reconcileErrors = 0;
  if (stripe) {
    reconciled = 0;
    const orgs = await db
      .select({ id: organisations.id })
      .from(organisations)
      .where(
        or(
          and(
            isNotNull(organisations.stripeSubscriptionId),
            sql`COALESCE(${organisations.stripeSubscriptionStatus}, '') <> 'canceled'`,
          ),
          // A checkout was started and no subscription is known: if it was
          // paid and the webhook never arrived, this takes it over.
          and(isNotNull(organisations.stripeCustomerId), isNull(organisations.stripeSubscriptionId)),
          // The same for an organisation whose subscription ended: it may
          // have paid a new checkout since, and without its events it would
          // stay cancelled, booking page closed, while it pays (S2CC-1).
          // `refreshSubscription` looks at the customer's subscriptions at
          // Stripe; with none that is live it changes nothing.
          and(
            isNotNull(organisations.stripeCustomerId),
            eq(organisations.stripeSubscriptionStatus, "canceled"),
          ),
        ),
      );
    for (const { id } of orgs) {
      try {
        if (await refreshSubscription(stripe, id)) reconciled += 1;
      } catch (err) {
        reconcileErrors += 1;
        console.error("[billing] reconcile failed", { orgId: id, err: loggable(err) });
      }
    }
  }
  const unconfirmed = await removeUnconfirmedSignups(now);

  return {
    eventsPruned: pruned.length,
    ledgerMismatches,
    reconciled,
    reconcileErrors,
    unconfirmedSignupsRemoved: unconfirmed.length,
    payments: await comparePayments(now),
  };
}
