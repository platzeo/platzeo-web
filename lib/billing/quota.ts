/**
 * Monthly reservation quota: counting, pack credits, grace, release.
 *
 * What counts (decisions B3 to B6): reservations guests make online. One unit
 * when the reservation is created, by creation time, in the Berlin calendar
 * month. Order of allowances: monthly quota, then pack credits, then a free
 * grace of 20 % (at least 10), then online booking stops. A reservation that
 * is cancelled before its start gives its unit back.
 *
 * Concurrency: the `billing_periods` row of the organisation and month is the
 * lock. Every counted booking takes it `FOR UPDATE` inside its own
 * transaction, so bookings of one organisation pass the counter one at a
 * time, whatever restaurant or date they are for. Lock order is always
 * booking advisory lock -> billing_periods -> organisations. Webhook and cron
 * code lock `organisations` only, so there is no cycle.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingPeriods,
  creditLedger,
  organisations,
  reservations,
  reservationUsage,
  restaurants,
} from "@/lib/db/schema";
import { BookingConflictError, slotInstant, timeToMinutes } from "@/lib/availability";
import { payOffMissing } from "./credits";
import { QUOTA_WARNING_SHARE } from "./plans";
import { resolveBillingState, type BillingState, type DbOrTx, type Tx } from "./state";
import { billingPeriodFor } from "./time";

export type UsageBucket = (typeof reservationUsage.$inferSelect)["bucket"];

export interface UsageSnapshot {
  period: string;
  used: number;
  packUsed: number;
  overage: number;
}

export type QuotaPhase = "unmetered" | "plan" | "pack" | "grace" | "stopped";

export interface QuotaStatus {
  /** No counter applies: exempt, trial, unlimited plan, or not in service. */
  metered: boolean;
  phase: QuotaPhase;
  quota: number | null;
  used: number;
  planLeft: number;
  packCredits: number;
  grace: number;
  graceUsed: number;
  graceLeft: number;
  /** used / quota, 0..1+ (0 when unmetered). */
  share: number;
}

export type QuotaMailKind = "quota_80" | "quota_100" | "grace_started" | "quota_stopped";

/** Does the monthly quota apply to this organisation right now? */
export function isMetered(state: BillingState): boolean {
  return (
    !state.exempt &&
    (state.status === "active" || state.status === "past_due") &&
    state.plan.reservationQuota != null
  );
}

/** Pure: where the organisation stands in its allowances this month. */
export function quotaStatus(state: BillingState, usage: UsageSnapshot | null): QuotaStatus {
  const quota = state.plan.reservationQuota;
  const used = usage?.used ?? 0;
  const graceUsed = usage?.overage ?? 0;
  if (!isMetered(state) || quota == null) {
    return {
      metered: false,
      phase: "unmetered",
      quota,
      used,
      planLeft: 0,
      packCredits: state.packCredits,
      grace: 0,
      graceUsed,
      graceLeft: 0,
      share: 0,
    };
  }
  const grace = state.plan.graceReservations;
  const planLeft = Math.max(0, quota - used);
  const graceLeft = Math.max(0, grace - graceUsed);
  const phase: QuotaPhase =
    planLeft > 0 ? "plan" : state.packCredits > 0 ? "pack" : graceLeft > 0 ? "grace" : "stopped";
  return {
    metered: true,
    phase,
    quota,
    used,
    planLeft,
    packCredits: state.packCredits,
    grace,
    graceUsed,
    graceLeft,
    share: quota > 0 ? used / quota : 1,
  };
}

/** Counter row of a month (zeros when nothing was counted yet). Read-only. */
export async function loadUsage(
  orgId: string,
  period: string = billingPeriodFor(),
  conn: DbOrTx = db,
): Promise<UsageSnapshot> {
  const [row] = await conn
    .select({
      used: billingPeriods.used,
      packUsed: billingPeriods.packUsed,
      overage: billingPeriods.overage,
    })
    .from(billingPeriods)
    .where(and(eq(billingPeriods.orgId, orgId), eq(billingPeriods.period, period)))
    .limit(1);
  return { period, used: row?.used ?? 0, packUsed: row?.packUsed ?? 0, overage: row?.overage ?? 0 };
}

/** Reservations counted in a month, whatever the bucket (for "37 this month" on Max and in the trial). */
export async function countReservationsInPeriod(
  orgId: string,
  period: string = billingPeriodFor(),
  conn: DbOrTx = db,
): Promise<number> {
  const [row] = await conn
    .select({ n: sql<number>`count(*)::int` })
    .from(reservationUsage)
    .where(
      and(
        eq(reservationUsage.orgId, orgId),
        eq(reservationUsage.period, period),
        sql`${reservationUsage.releasedAt} IS NULL`,
      ),
    );
  return row?.n ?? 0;
}

export interface ConsumeResult {
  /** `null`: the restaurant has no organisation, nothing was recorded. */
  bucket: UsageBucket | null;
  orgId: string | null;
  period: string;
  /** Usage mails whose threshold this booking crossed. Send after commit. */
  notifications: QuotaMailKind[];
}

async function lockPeriodRow(tx: Tx, orgId: string, period: string) {
  await tx.insert(billingPeriods).values({ orgId, period }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(billingPeriods)
    .where(and(eq(billingPeriods.orgId, orgId), eq(billingPeriods.period, period)))
    .for("update");
  return row;
}

async function takePackCredit(tx: Tx, orgId: string, reservationId: string): Promise<boolean> {
  const [org] = await tx
    .update(organisations)
    .set({ packCredits: sql`${organisations.packCredits} - 1` })
    .where(and(eq(organisations.id, orgId), sql`${organisations.packCredits} > 0`))
    .returning({ balance: organisations.packCredits });
  if (!org) return false;
  await tx.insert(creditLedger).values({
    orgId,
    delta: -1,
    reason: "consume",
    reservationId,
    balanceAfter: org.balance,
    // Under the lock, not at the start of the booking: payOffMissing compares it.
    createdAt: sql`clock_timestamp()`,
  });
  return true;
}

/**
 * Count one online reservation against the organisation's allowance.
 *
 * Call inside the booking transaction, after the reservation row is inserted
 * and as late as possible (the counter lock is held until commit). Throws
 * `BookingConflictError` with code `BOOKING_DISABLED` when nothing is left or
 * the organisation is paused; the caller's transaction then rolls back and
 * the reservation does not exist.
 *
 * Only guest-made online reservations go through here. Staff entries, event
 * signups and resource bookings are never counted.
 */
export async function consumeReservationQuota(
  tx: Tx,
  args: { restaurantId: string; reservationId: string; now?: Date; lang?: string | null },
): Promise<ConsumeResult> {
  const now = args.now ?? new Date();
  const period = billingPeriodFor(now);

  const [row] = await tx
    .select({ org: organisations })
    .from(restaurants)
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .where(eq(restaurants.id, args.restaurantId))
    .limit(1);
  const org = row?.org;
  if (!org) return { bucket: null, orgId: null, period, notifications: [] };

  const state = resolveBillingState(org, now);
  const closed = () => BookingConflictError.code("BOOKING_DISABLED", args.lang, undefined, 403);
  const record = async (bucket: UsageBucket) => {
    await tx.insert(reservationUsage).values({
      reservationId: args.reservationId,
      orgId: org.id,
      restaurantId: args.restaurantId,
      period,
      bucket,
      createdAt: now,
    });
  };

  if (state.exempt) {
    await record("exempt");
    return { bucket: "exempt", orgId: org.id, period, notifications: [] };
  }
  if (!state.serviceActive) throw closed();
  if (state.status === "trialing") {
    await record("trial");
    return { bucket: "trial", orgId: org.id, period, notifications: [] };
  }
  const quota = state.plan.reservationQuota;
  if (quota == null) {
    await record("unlimited");
    return { bucket: "unlimited", orgId: org.id, period, notifications: [] };
  }

  // From here on bookings of this organisation are serialised.
  const counter = await lockPeriodRow(tx, org.id, period);
  const grace = state.plan.graceReservations;
  let { used, packUsed, overage } = counter;
  let bucket: UsageBucket;

  if (used < quota) {
    bucket = "plan";
    used += 1;
  } else if (await takePackCredit(tx, org.id, args.reservationId)) {
    bucket = "pack";
    packUsed += 1;
  } else if (overage < grace) {
    bucket = "overage";
    overage += 1;
  } else {
    throw closed();
  }

  // Which mails does this booking trigger? Decided here, under the lock, so
  // two parallel bookings cannot both cross the same threshold.
  const notifications: QuotaMailKind[] = [];
  const marks: Partial<typeof billingPeriods.$inferInsert> = {};
  if (!counter.notified80At && used >= Math.ceil(quota * QUOTA_WARNING_SHARE) && used < quota) {
    marks.notified80At = now;
    notifications.push("quota_80");
  }
  if (!counter.notified100At && used >= quota) {
    marks.notified100At = now;
    // Reaching 100 % makes the 80 % mail pointless if it never went out.
    if (!counter.notified80At) marks.notified80At = now;
    notifications.push("quota_100");
  }
  if (!counter.notifiedGraceAt && bucket === "overage") {
    marks.notifiedGraceAt = now;
    notifications.push("grace_started");
  }
  if (!counter.notifiedStoppedAt && bucket === "overage" && overage >= grace) {
    // The last free reservation is gone; the pack balance was already zero.
    marks.notifiedStoppedAt = now;
    notifications.push("quota_stopped");
  }

  await tx
    .update(billingPeriods)
    .set({ used, packUsed, overage, ...marks })
    .where(and(eq(billingPeriods.orgId, org.id), eq(billingPeriods.period, period)));
  await record(bucket);

  return { bucket, orgId: org.id, period, notifications };
}

/**
 * Give the unit of a counted reservation back (decision B4).
 *
 * Call in the same transaction that cancels the reservation: guest cancel,
 * the restaurant declining or cancelling, an expired e-mail verification.
 * Does nothing when the reservation was never counted, was already released,
 * or has already started (no-shows and late cancellations count). A plan or
 * grace unit only goes back while its month is still running; a pack credit
 * always returns to the balance, unless its pack was refunded in the meantime.
 *
 * Returns true when a unit was given back.
 */
export async function releaseReservationQuota(
  tx: Tx,
  reservationId: string,
  /** `unpaid`: the guest never paid for it, so it never was a reservation, whenever its hold ends. */
  opts: { now?: Date; unpaid?: boolean } = {},
): Promise<boolean> {
  const now = opts.now ?? new Date();

  const [row] = await tx
    .select({
      usage: reservationUsage,
      date: reservations.date,
      time: reservations.time,
    })
    .from(reservationUsage)
    .innerJoin(reservations, eq(reservations.id, reservationUsage.reservationId))
    .where(eq(reservationUsage.reservationId, reservationId))
    .limit(1);
  if (!row || row.usage.releasedAt) return false;

  const startsAt = slotInstant(row.date, timeToMinutes(row.time));
  if (startsAt.getTime() <= now.getTime() && !opts.unpaid) return false;

  const { orgId, period } = row.usage;
  const metered = row.usage.bucket === "plan" || row.usage.bucket === "pack" || row.usage.bucket === "overage";
  if (metered) await lockPeriodRow(tx, orgId, period);

  // Claim the release; a concurrent cancel of the same reservation loses here.
  const [claimed] = await tx
    .update(reservationUsage)
    .set({ releasedAt: now })
    .where(
      and(
        eq(reservationUsage.reservationId, reservationId),
        sql`${reservationUsage.releasedAt} IS NULL`,
      ),
    )
    .returning({ bucket: reservationUsage.bucket });
  if (!claimed) return false;
  if (!metered) return true;

  // A hold nobody paid for never counted, also when it ends after midnight.
  const sameMonth = opts.unpaid || period === billingPeriodFor(now);
  const where = and(eq(billingPeriods.orgId, orgId), eq(billingPeriods.period, period));

  if (claimed.bucket === "plan" && sameMonth) {
    await tx
      .update(billingPeriods)
      .set({ used: sql`GREATEST(${billingPeriods.used} - 1, 0)` })
      .where(where);
  } else if (claimed.bucket === "overage" && sameMonth) {
    await tx
      .update(billingPeriods)
      .set({ overage: sql`GREATEST(${billingPeriods.overage} - 1, 0)` })
      .where(where);
  } else if (claimed.bucket === "pack") {
    await tx
      .update(billingPeriods)
      .set({ packUsed: sql`GREATEST(${billingPeriods.packUsed} - 1, 0)` })
      .where(where);
    const [org] = await tx
      .update(organisations)
      .set({ packCredits: sql`${organisations.packCredits} + 1` })
      .where(eq(organisations.id, orgId))
      .returning({ balance: organisations.packCredits });
    if (org) {
      await tx.insert(creditLedger).values({
        orgId,
        delta: 1,
        reason: "release",
        reservationId,
        balanceAfter: org.balance,
        createdAt: sql`clock_timestamp()`,
      });
      await payOffMissing(tx, orgId, reservationId);
    }
  }
  return true;
}

/**
 * Count a reservation again after staff un-cancelled it. Never refuses: a
 * host must always be able to restore a booking. It goes to the monthly
 * quota, else a pack credit, else grace (which may then exceed its limit).
 * A reservation from an earlier month is only marked as counted again.
 *
 * Returns true when the reservation is counted again.
 */
export async function restoreReservationQuota(
  tx: Tx,
  reservationId: string,
  opts: { now?: Date } = {},
): Promise<boolean> {
  const now = opts.now ?? new Date();
  const [usage] = await tx
    .select()
    .from(reservationUsage)
    .where(eq(reservationUsage.reservationId, reservationId))
    .limit(1);
  if (!usage || !usage.releasedAt) return false;

  // Claim first; a concurrent restore of the same reservation loses here.
  const [claimed] = await tx
    .update(reservationUsage)
    .set({ releasedAt: null })
    .where(
      and(
        eq(reservationUsage.reservationId, reservationId),
        sql`${reservationUsage.releasedAt} IS NOT NULL`,
      ),
    )
    .returning({ id: reservationUsage.reservationId });
  if (!claimed) return false;

  const metered = usage.bucket === "plan" || usage.bucket === "pack" || usage.bucket === "overage";
  if (!metered || usage.period !== billingPeriodFor(now)) return true;

  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, usage.orgId))
    .limit(1);
  const quota = org ? resolveBillingState(org, now).plan.reservationQuota : null;
  const counter = await lockPeriodRow(tx, usage.orgId, usage.period);
  const where = and(
    eq(billingPeriods.orgId, usage.orgId),
    eq(billingPeriods.period, usage.period),
  );
  let bucket: UsageBucket;
  if (quota == null || counter.used < quota) {
    bucket = "plan";
    await tx.update(billingPeriods).set({ used: counter.used + 1 }).where(where);
  } else if (await takePackCredit(tx, usage.orgId, reservationId)) {
    bucket = "pack";
    await tx.update(billingPeriods).set({ packUsed: counter.packUsed + 1 }).where(where);
  } else {
    bucket = "overage";
    await tx.update(billingPeriods).set({ overage: counter.overage + 1 }).where(where);
  }
  await tx
    .update(reservationUsage)
    .set({ bucket })
    .where(eq(reservationUsage.reservationId, reservationId));
  return true;
}
