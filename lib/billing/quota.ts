/**
 * Monthly reservation quota: counting, pack credits, what is above them, release.
 *
 * What counts (decisions B3 to B6): reservations guests make online. One unit
 * when the reservation is created, by creation time, in the Berlin calendar
 * month. Order of allowances: monthly quota, then pack credits. Above that
 * guests can still book, free of charge and without an end, for the first and
 * the second month in a row. From the third month in a row there is a grace of
 * 20 % (at least 10), then online booking stops. A reservation that is
 * cancelled before its start gives its unit back.
 *
 * A month is above the limit when more reservations were counted than its
 * quota and the pack credits left at its end cover, whether or not booking
 * closed. `billing_periods.quota` keeps the quota a month had.
 *
 * Concurrency: the `billing_periods` row of the organisation and month is the
 * lock. Every counted booking takes it `FOR UPDATE` inside its own
 * transaction, so bookings of one organisation pass the counter one at a
 * time, whatever restaurant or date they are for. Lock order is always
 * booking advisory lock -> billing_periods -> organisations. Webhook and cron
 * code lock `organisations` only, so there is no cycle.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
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
import { QUOTA_OPEN_MONTHS, QUOTA_WARNING_SHARE } from "./plans";
import { resolveBillingState, type BillingState, type DbOrTx, type Tx } from "./state";
import { billingPeriodFor, billingPeriodResetAt, previousBillingPeriod } from "./time";

export type UsageBucket = (typeof reservationUsage.$inferSelect)["bucket"];

export interface UsageSnapshot {
  period: string;
  used: number;
  packUsed: number;
  overage: number;
  /** The highest quota that applied while this month was counted; null: nothing counted yet. */
  quota?: number | null;
  /** The months right before this one, latest first, as far back as the rule looks. */
  before?: readonly PastMonth[];
}

/** A finished month, as far as it matters for the months after it. */
export interface PastMonth {
  /** Null: nothing was counted, or it is from before the months were compared. */
  quota: number | null;
  /** Counted against the quota, with those above it, without those from packs. */
  counted: number;
  /** Pack credits left when it ended. */
  credits: number;
}

/**
 * - `over`: quota and packs are used up, guests can still book without an end.
 * - `grace`: the same in the third month in a row, a few more are let through.
 * - `stopped`: those are used up too, online booking is closed.
 */
export type QuotaPhase = "unmetered" | "plan" | "pack" | "over" | "grace" | "stopped";

export interface QuotaStatus {
  /** No counter applies: exempt, trial, unlimited plan, or not in service. */
  metered: boolean;
  phase: QuotaPhase;
  quota: number | null;
  /** Counted this month, with those above the quota, without those from packs. */
  used: number;
  planLeft: number;
  packCredits: number;
  /** How many of `used` are above the quota. Nothing is charged for them. */
  over: number;
  /** Months in a row above the limit right before this one, at most QUOTA_OPEN_MONTHS. */
  monthsOver: number;
  grace: number;
  /** Left of the grace, should booking close this month. */
  graceLeft: number;
  /** used / quota, 0..1+ (0 when unmetered). */
  share: number;
}

export type QuotaMailKind = "quota_80" | "quota_100" | "quota_packs_empty" | "quota_stopped";

/** Does the monthly quota apply to this organisation right now? */
export function isMetered(state: BillingState): boolean {
  return (
    !state.exempt &&
    (state.status === "active" || state.status === "past_due") &&
    state.plan.reservationQuota != null
  );
}

/**
 * Pure: how many months in a row right before this one were above the limit.
 * A month with a lower quota than a later one ends the row: the plan has been
 * raised since.
 */
export function monthsOverLimit(quota: number, before: readonly PastMonth[]): number {
  let highest = quota;
  let months = 0;
  for (const month of before.slice(0, QUOTA_OPEN_MONTHS)) {
    if (month.quota == null || month.quota < highest) break;
    if (month.counted <= month.quota + month.credits) break;
    highest = month.quota;
    months += 1;
  }
  return months;
}

/** Pure: where the organisation stands in its allowances this month. */
export function quotaStatus(state: BillingState, usage: UsageSnapshot | null): QuotaStatus {
  const quota = state.plan.reservationQuota;
  // One pool: a plan unit that a cancellation gave back is no free place while
  // others are above the quota.
  const used = (usage?.used ?? 0) + (usage?.overage ?? 0);
  if (!isMetered(state) || quota == null) {
    return {
      metered: false,
      phase: "unmetered",
      quota,
      used,
      planLeft: 0,
      packCredits: state.packCredits,
      over: 0,
      monthsOver: 0,
      grace: 0,
      graceLeft: 0,
      share: 0,
    };
  }
  const grace = state.plan.graceReservations;
  const planLeft = Math.max(0, quota - used);
  const over = Math.max(0, used - quota);
  const monthsOver = monthsOverLimit(Math.max(quota, usage?.quota ?? 0), usage?.before ?? []);
  const graceLeft = Math.max(0, grace - over);
  const phase: QuotaPhase =
    planLeft > 0
      ? "plan"
      : state.packCredits > 0
        ? "pack"
        : monthsOver < QUOTA_OPEN_MONTHS
          ? "over"
          : graceLeft > 0
            ? "grace"
            : "stopped";
  return {
    metered: true,
    phase,
    quota,
    used,
    planLeft,
    packCredits: state.packCredits,
    over,
    monthsOver,
    grace,
    graceLeft,
    share: quota > 0 ? used / quota : 1,
  };
}

/**
 * Counters of a month with the months before it, per organisation. Read-only.
 * Without `orgIds` for every organisation; one without counters is left out.
 */
export async function loadUsages(
  orgIds: readonly string[] | null,
  period: string = billingPeriodFor(),
  conn: DbOrTx = db,
): Promise<Map<string, UsageSnapshot>> {
  if (orgIds && orgIds.length === 0) return new Map();
  const past: string[] = [];
  while (past.length < QUOTA_OPEN_MONTHS) past.push(previousBillingPeriod(past.at(-1) ?? period));

  // The balance a past month ended with is in the ledger. It is only asked for
  // where it can matter: in a month above its quota.
  const creditsAtEnd = sql<number>`case ${sql.join(
    past.map(
      (month) => sql`when "billing_periods"."period" = ${month}::date
        and "billing_periods"."used" + "billing_periods"."overage" > "billing_periods"."quota"
        then coalesce((
          select l.balance_after from credit_ledger l
          where l.org_id = "billing_periods"."org_id" and l.unit = 'reservation'
            and l.created_at < ${billingPeriodResetAt(month).toISOString()}::timestamptz
          order by l.seq desc limit 1), 0)`,
    ),
    sql` `,
  )} else 0 end`;

  const rows = await conn
    .select({
      orgId: billingPeriods.orgId,
      period: billingPeriods.period,
      used: billingPeriods.used,
      packUsed: billingPeriods.packUsed,
      overage: billingPeriods.overage,
      quota: billingPeriods.quota,
      credits: creditsAtEnd,
    })
    .from(billingPeriods)
    .where(
      and(
        inArray(billingPeriods.period, [period, ...past]),
        orgIds ? inArray(billingPeriods.orgId, [...orgIds]) : undefined,
      ),
    );

  const usages = new Map<string, UsageSnapshot>();
  for (const orgId of new Set(rows.map((r) => r.orgId))) {
    const own = new Map(rows.filter((r) => r.orgId === orgId).map((r) => [r.period, r]));
    const now = own.get(period);
    usages.set(orgId, {
      period,
      used: now?.used ?? 0,
      packUsed: now?.packUsed ?? 0,
      overage: now?.overage ?? 0,
      quota: now?.quota ?? null,
      before: past.map((month) => {
        const row = own.get(month);
        return { quota: row?.quota ?? null, counted: (row?.used ?? 0) + (row?.overage ?? 0), credits: row?.credits ?? 0 };
      }),
    });
  }
  return usages;
}

/** Counters of one organisation (zeros when nothing was counted yet). Read-only. */
export async function loadUsage(
  orgId: string,
  period: string = billingPeriodFor(),
  conn: DbOrTx = db,
): Promise<UsageSnapshot> {
  return (await loadUsages([orgId], period, conn)).get(orgId) ?? { period, used: 0, packUsed: 0, overage: 0 };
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

/** The balance after the credit was taken, or null when there was none. */
async function takePackCredit(tx: Tx, orgId: string, reservationId: string): Promise<number | null> {
  const [org] = await tx
    .update(organisations)
    .set({ packCredits: sql`${organisations.packCredits} - 1` })
    .where(and(eq(organisations.id, orgId), sql`${organisations.packCredits} > 0`))
    .returning({ balance: organisations.packCredits });
  if (!org) return null;
  await tx.insert(creditLedger).values({
    orgId,
    delta: -1,
    reason: "consume",
    reservationId,
    balanceAfter: org.balance,
    createdAt: sql`clock_timestamp()`,
  });
  return org.balance;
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
  const before = await loadUsage(org.id, period, tx);
  // Another booking may have taken a credit while this one waited for the lock.
  const [fresh] = await tx
    .select({ packCredits: organisations.packCredits })
    .from(organisations)
    .where(eq(organisations.id, org.id));
  let credits = fresh?.packCredits ?? 0;
  let { used, packUsed, overage } = counter;
  let bucket: UsageBucket;

  let status = quotaStatus({ ...state, packCredits: credits }, before);
  if (status.phase === "pack") {
    const left = await takePackCredit(tx, org.id, args.reservationId);
    credits = left ?? 0;
    // Refunded in this very moment: go on as if there had been none.
    if (left == null) status = quotaStatus({ ...state, packCredits: 0 }, before);
  }
  if (status.phase === "stopped") throw closed();
  if (status.phase === "plan") {
    bucket = "plan";
    used += 1;
  } else if (status.phase === "pack") {
    bucket = "pack";
    packUsed += 1;
  } else {
    bucket = "overage";
    overage += 1;
  }
  const after = quotaStatus({ ...state, packCredits: credits }, { ...before, used, packUsed, overage });

  // Which mails does this booking trigger? Decided here, under the lock, so
  // two parallel bookings cannot both cross the same threshold.
  const notifications: QuotaMailKind[] = [];
  const marks: Partial<typeof billingPeriods.$inferInsert> = {};
  if (!counter.notified80At && after.used >= Math.ceil(quota * QUOTA_WARNING_SHARE) && after.used < quota) {
    marks.notified80At = now;
    notifications.push("quota_80");
  }
  if (!counter.notified100At && after.used >= quota) {
    marks.notified100At = now;
    // Reaching 100 % makes the 80 % mail pointless if it never went out.
    if (!counter.notified80At) marks.notified80At = now;
    notifications.push("quota_100");
  }
  if (!counter.notifiedPacksEmptyAt && packUsed > 0 && after.used >= quota && credits === 0) {
    marks.notifiedPacksEmptyAt = now;
    notifications.push("quota_packs_empty");
  }
  if (!counter.notifiedStoppedAt && after.phase === "stopped") {
    // The last free reservation is gone; the pack balance was already zero.
    marks.notifiedStoppedAt = now;
    notifications.push("quota_stopped");
  }

  await tx
    .update(billingPeriods)
    .set({ used, packUsed, overage, quota: Math.max(counter.quota ?? 0, quota), ...marks })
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
 * unit above the quota only goes back while its month is still running; a pack credit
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
      await payOffMissing(tx, { orgId, unit: "reservation", usedBy: { reservationId } });
    }
  }
  return true;
}

/**
 * Count a reservation again after staff un-cancelled it. Never refuses: a
 * host must always be able to restore a booking. It goes to the monthly
 * quota, else a pack credit, else above the limit (also where that is closed).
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
  if (quota == null || counter.used + counter.overage < quota) {
    bucket = "plan";
    await tx.update(billingPeriods).set({ used: counter.used + 1 }).where(where);
  } else if ((await takePackCredit(tx, usage.orgId, reservationId)) != null) {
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
