/**
 * How long a restaurant keeps a guest's personal data, and the nightly job
 * that anonymises what is older (decision B20). Wired into
 * GET /api/cron/events?job=prune.
 *
 * The rule: a guest is anonymised 36 months after their last sign of life
 * in the restaurant. A sign of life is a reservation (its day, or the day
 * it was made), an activity booking, an event signup, or anything on a
 * loyalty card (issued, stamped, redeemed). A guest row nobody ever booked
 * with counts from the day it was created.
 *
 * Kept, whatever their age:
 *  - guests with an active loyalty card (the card is a running relation the
 *    guest entered into; a blocked or expired card does not keep them),
 *  - guests linked to a guest account (/my): the person can delete that
 *    account themselves,
 *  - the shared rows (walk-ins, "Gelöschter Gast"), which are nobody.
 *
 * What "anonymised" means is in lib/guests/anonymise.ts, the same function
 * an owner's manual delete uses: the reservations stay for the statistics
 * and point at "Gelöschter Gast", everything personal goes.
 *
 * The job works guest by guest, each in a transaction of its own, in batches
 * ordered by id. It can be stopped at any point and started again; a second
 * run finds nothing the first one finished. One run handles a bounded number
 * of guests, the next night takes the rest.
 */
import { and, asc, eq, gt, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guests,
  loyaltyCards,
  loyaltyTransactions,
  reservations,
  resourceBookings,
} from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";
import { anonymiseGuest, NO_COUNTS, type AnonymisedCounts } from "./anonymise";
import { GUEST_RETENTION_MONTHS } from "./retention-period";

export { GUEST_RETENTION_MONTHS };

/** Guests read per query. */
export const RETENTION_BATCH_SIZE = 200;
/** Guests looked at per run; the rest waits for the next night. */
export const RETENTION_MAX_PER_RUN = 2000;

export type RetentionCutoff = {
  /** Anything before this instant is past its retention. */
  at: Date;
  /** The same as a calendar day in the restaurant's time zone (YYYY-MM-DD). */
  day: string;
};

export function retentionCutoff(now: Date = new Date()): RetentionCutoff {
  const at = new Date(now.getTime());
  at.setUTCMonth(at.getUTCMonth() - GUEST_RETENTION_MONTHS);
  return { at, day: dateStrInTz(at) };
}

/**
 * True for a guest row whose last sign of life is before the cutoff and that
 * nothing keeps. Written against `guests`, for a WHERE clause.
 */
export function pastRetention(cutoff: RetentionCutoff): SQL {
  const at = sql`${cutoff.at.toISOString()}::timestamptz`;
  return sql`(
    ${guests.createdAt} < ${at}
    AND ${guests.accountId} IS NULL
    AND ${guests.email} <> ${DELETED_GUEST_EMAIL}
    AND ${guests.email} <> ${WALKIN_GUEST_EMAIL}
    AND ${guests.email} NOT LIKE ${"%@walkin.platzeo.de"}
    AND NOT EXISTS (
      SELECT 1 FROM ${reservations}
      WHERE ${reservations.guestId} = ${guests.id}
        AND (${reservations.date} >= ${cutoff.day}::date OR ${reservations.createdAt} >= ${at})
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${resourceBookings}
      WHERE ${resourceBookings.guestId} = ${guests.id}
        AND (${resourceBookings.endsAt} >= ${at} OR ${resourceBookings.createdAt} >= ${at})
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${loyaltyCards}
      WHERE ${loyaltyCards.guestId} = ${guests.id}
        AND (
          ${loyaltyCards.status} = 'active'
          OR ${loyaltyCards.issuedAt} >= ${at}
          OR ${loyaltyCards.lastUsedAt} >= ${at}
          OR EXISTS (
            SELECT 1 FROM ${loyaltyTransactions}
            WHERE ${loyaltyTransactions.cardId} = ${loyaltyCards.id}
              AND ${loyaltyTransactions.createdAt} >= ${at}
          )
        )
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${eventSignups}
      JOIN ${events} ON ${events.id} = ${eventSignups.eventId}
      WHERE ${events.restaurantId} = ${guests.restaurantId}
        AND lower(${eventSignups.email}) = lower(${guests.email})
        AND (${events.endsAt} >= ${at} OR ${eventSignups.createdAt} >= ${at})
    )
  )`;
}

export type RetentionReport = AnonymisedCounts & {
  /** Guests anonymised in this run. */
  guests: number;
  /** Restaurants those guests belonged to. */
  restaurants: number;
  /** Guests the run could not anonymise; they are tried again next time. */
  failed: number;
  /** The run stopped at its limit; more guests are waiting. */
  more: boolean;
  /** Last day that is past its retention (YYYY-MM-DD). */
  cutoff: string;
};

export type RetentionOptions = {
  batchSize?: number;
  maxPerRun?: number;
};

function errorCode(err: unknown): string {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code ?? "unknown";
}

/**
 * Anonymise every guest past the retention period. Safe to run as often as
 * you like and to interrupt. Writes one audit entry per run, with counts
 * only.
 */
export async function runGuestRetention(
  now: Date = new Date(),
  options: RetentionOptions = {},
): Promise<RetentionReport> {
  const cutoff = retentionCutoff(now);
  const batchSize = Math.max(1, options.batchSize ?? RETENTION_BATCH_SIZE);
  const maxPerRun = Math.max(1, options.maxPerRun ?? RETENTION_MAX_PER_RUN);
  const due = pastRetention(cutoff);

  const totals: AnonymisedCounts = { ...NO_COUNTS };
  const restaurantIds = new Set<string>();
  let anonymised = 0;
  let failed = 0;
  let looked = 0;
  let more = false;
  // Keyset over the id: a guest that failed is not picked again in this run.
  let after: string | null = null;

  for (;;) {
    const limit = Math.min(batchSize, maxPerRun - looked);
    if (limit <= 0) {
      more = true;
      break;
    }
    const batch: { id: string }[] = await db
      .select({ id: guests.id })
      .from(guests)
      .where(and(due, after ? gt(guests.id, after) : undefined))
      .orderBy(asc(guests.id))
      .limit(limit);
    if (batch.length === 0) break;

    for (const { id } of batch) {
      after = id;
      looked += 1;
      try {
        const done = await db.transaction(async (tx) => {
          // Locked and checked again: a booking may have come in since the
          // list was read, or another run was faster.
          const [guest] = await tx
            .select({
              id: guests.id,
              restaurantId: guests.restaurantId,
              email: guests.email,
              accountId: guests.accountId,
            })
            .from(guests)
            .where(and(eq(guests.id, id), due))
            .limit(1)
            .for("update");
          if (!guest) return null;
          return { restaurantId: guest.restaurantId, counts: await anonymiseGuest(tx, guest, now) };
        });
        if (!done) continue;
        anonymised += 1;
        restaurantIds.add(done.restaurantId);
        for (const key of Object.keys(totals) as (keyof AnonymisedCounts)[]) {
          totals[key] += done.counts[key];
        }
      } catch (err) {
        failed += 1;
        // The id and the database's error code only: the message of a failed
        // query carries its parameters, and those include the address.
        console.error(`[guest-retention] could not anonymise guest ${id}: ${errorCode(err)}`);
      }
    }
    if (batch.length < limit) break;
  }

  const report: RetentionReport = {
    guests: anonymised,
    restaurants: restaurantIds.size,
    ...totals,
    failed,
    more,
    cutoff: cutoff.day,
  };

  // One entry per run, by the system, with counts and never a name.
  await recordEvent(
    { system: "cron" },
    {
      action: "guest.retention",
      restaurantId: null,
      organisationId: null,
      summary: retentionSummary(anonymised),
      meta: { ...report, retentionMonths: GUEST_RETENTION_MONTHS },
    },
  );

  return report;
}

/** The line of the audit entry. Pure. */
export function retentionSummary(count: number): string {
  if (count === 0) {
    return `Aufbewahrungsfrist geprüft: keine Gästedaten älter als ${GUEST_RETENTION_MONTHS} Monate`;
  }
  const who = count === 1 ? "1 Gast" : `${new Intl.NumberFormat("de-DE").format(count)} Gäste`;
  return `${who} nach ${GUEST_RETENTION_MONTHS} Monaten ohne Besuch anonymisiert`;
}
