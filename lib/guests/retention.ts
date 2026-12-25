/**
 * How long a restaurant keeps a guest's personal data, and the nightly job
 * that anonymises what is older (decision B20). Wired into
 * GET /api/cron/events?job=prune.
 *
 * The rule: a guest is anonymised 36 months after their last sign of life
 * in the restaurant. A sign of life is a reservation (its day, or the day
 * it was made), an activity booking, an event signup, a place on the
 * waitlist, a reservation that repeats and still goes on, a payment, a
 * voucher bought by or for them, or the use of a loyalty card: its issue, a stamp or points (an "earn", or a correction by
 * staff that adds to the balance) and a redemption, read from the card's
 * own transactions. A guest row nobody ever booked with counts from the day
 * it was created.
 *
 * A loyalty card does not keep its guest by being there (ORG-011, owner's
 * decision 2026-10-12): a card without a stamp, points or a redemption for
 * 36 months no longer protects the guest, whatever its status or expiry
 * date. A correction that takes away, and the expiry of a balance, are not
 * a use.
 *
 * A guest who gets the newsletter keeps the row with name, address and
 * consent, because the newsletter goes on (owner, 2026-12-25). Everything
 * else goes like that of any other guest, the visits too. After they
 * unsubscribed the next run takes the rest.
 *
 * Kept, whatever their age:
 *  - guests linked to a guest account (/my): the account is the person's
 *    own and keeps their history together,
 *  - the shared rows (walk-ins, "Gelöschter Gast"), which are nobody.
 *
 * What "anonymised" means is in lib/guests/anonymise.ts, the same function
 * an owner's manual delete uses: the reservations stay for the statistics
 * and point at "Gelöschter Gast", everything personal goes.
 *
 * Somebody who only ever signed up for an event has no guest row: a signup
 * carries its own name and address. Those signups are blanked in a second
 * step, 36 months after the event, unless they were made from a guest
 * account. The head count of the event stays.
 *
 * The job works guest by guest, each in a transaction of its own, in batches
 * ordered by id. It can be stopped at any point and started again; a second
 * run finds nothing the first one finished. One run handles a bounded number
 * of guests, the next night takes the rest.
 */
import { and, asc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guestPayments,
  guests,
  loyaltyCards,
  loyaltyTransactions,
  reservationSeries,
  reservations,
  resourceBookings,
  restaurants,
  vouchers,
  waitlistEntries,
} from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { newsletterAskedAt } from "@/lib/integrations/newsletter";
import {
  DELETED_GUEST_EMAIL,
  DELETED_GUEST_FIRST_NAME,
  DELETED_GUEST_LAST_NAME,
  WALKIN_GUEST_EMAIL,
} from "@/lib/guest-placeholder";
import { retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";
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
  /** The instant the cutoff was counted back from. */
  now: Date;
};

export function retentionCutoff(now: Date = new Date()): RetentionCutoff {
  const at = new Date(now.getTime());
  at.setUTCMonth(at.getUTCMonth() - GUEST_RETENTION_MONTHS);
  return { at, day: dateStrInTz(at), now: new Date(now.getTime()) };
}

/** Gets the newsletter, or was sent to the service to confirm it. */
const subscribed = sql<boolean>`(${guests.marketingConsent} OR ${newsletterAskedAt} IS NOT NULL)`;

/** Does the row, or anything that belongs to it, say more than a subscription needs? */
const holdsMore = sql`(
  coalesce(${guests.phone}, '') <> '' OR coalesce(${guests.notes}, '') <> '' OR coalesce(${guests.allergies}, '') <> ''
  OR ${guests.vip} OR ${guests.noShowCount} <> 0 OR ${guests.reviewAskedAt} IS NOT NULL
  OR EXISTS (SELECT 1 FROM ${reservations} WHERE ${reservations.guestId} = ${guests.id})
  OR EXISTS (SELECT 1 FROM ${resourceBookings} WHERE ${resourceBookings.guestId} = ${guests.id})
  OR EXISTS (SELECT 1 FROM ${loyaltyCards} WHERE ${loyaltyCards.guestId} = ${guests.id})
  OR EXISTS (SELECT 1 FROM ${guestPayments} WHERE ${guestPayments.guestId} = ${guests.id})
  OR EXISTS (SELECT 1 FROM ${reservationSeries} WHERE ${reservationSeries.guestId} = ${guests.id})
  OR EXISTS (
    SELECT 1 FROM ${eventSignups}
    JOIN ${events} ON ${events.id} = ${eventSignups.eventId}
    WHERE ${events.restaurantId} = ${guests.restaurantId} AND lower(${eventSignups.email}) = lower(${guests.email})
  )
)`;

/**
 * True for a guest row whose last sign of life is before the cutoff and that
 * nothing keeps. Written against `guests`, for a WHERE clause.
 */
export function pastRetention(cutoff: RetentionCutoff): SQL {
  const at = sql`${cutoff.at.toISOString()}::timestamptz`;
  return sql`(
    ${guests.createdAt} < ${at}
    AND ${guests.accountId} IS NULL
    AND (NOT ${subscribed} OR ${holdsMore})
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
          ${loyaltyCards.issuedAt} >= ${at}
          OR EXISTS (
            SELECT 1 FROM ${loyaltyTransactions}
            WHERE ${loyaltyTransactions.cardId} = ${loyaltyCards.id}
              AND ${loyaltyTransactions.createdAt} >= ${at}
              AND (
                ${loyaltyTransactions.type} IN ('earn', 'redeem')
                OR (${loyaltyTransactions.type} = 'adjust' AND ${loyaltyTransactions.delta} > 0)
              )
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
    AND NOT EXISTS (
      SELECT 1 FROM ${waitlistEntries}
      WHERE ${waitlistEntries.restaurantId} = ${guests.restaurantId}
        AND ${waitlistEntries.email} = lower(${guests.email})
        AND (${waitlistEntries.date} >= ${cutoff.day}::date OR ${waitlistEntries.createdAt} >= ${at})
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${reservationSeries}
      WHERE ${reservationSeries.guestId} = ${guests.id}
        AND (
          ${reservationSeries.createdAt} >= ${at}
          OR ${reservationSeries.until} IS NULL
          OR ${reservationSeries.until} >= ${cutoff.day}::date
        )
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${guestPayments}
      WHERE ${guestPayments.guestId} = ${guests.id} AND ${guestPayments.createdAt} >= ${at}
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${vouchers}
      WHERE ${vouchers.restaurantId} = ${guests.restaurantId}
        AND ${vouchers.createdAt} >= ${at}
        AND (lower(${vouchers.buyerEmail}) = lower(${guests.email}) OR lower(${vouchers.deliverTo}) = lower(${guests.email}))
    )
  )`;
}

export type RetentionReport = AnonymisedCounts & {
  /** Guests anonymised in this run. */
  guests: number;
  /** Guests who get the newsletter: only name, address and consent are left. */
  subscribers: number;
  /** Restaurants those guests belonged to. */
  restaurants: number;
  /** Event signups blanked that belonged to no guest row. */
  signupsWithoutGuest: number;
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

type RestaurantCounts = { guests: number; subscribers: number; signups: number };

function countFor(
  perRestaurant: Map<string, RestaurantCounts>,
  restaurantId: string,
): RestaurantCounts {
  let entry = perRestaurant.get(restaurantId);
  if (!entry) {
    entry = { guests: 0, subscribers: 0, signups: 0 };
    perRestaurant.set(restaurantId, entry);
  }
  return entry;
}

function errorCode(err: unknown): string {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code ?? "unknown";
}

/**
 * Blank the event signups of people without a guest row, once the event and
 * the signup are past the cutoff. Signups made from a guest account are
 * kept while the account exists; signups of somebody who also has a guest
 * row follow that guest.
 */
async function anonymiseSignupsWithoutGuest(
  cutoff: RetentionCutoff,
  now: Date,
  batchSize: number,
  budget: number,
  perRestaurant: Map<string, RestaurantCounts>,
): Promise<{ count: number; more: boolean }> {
  const at = sql`${cutoff.at.toISOString()}::timestamptz`;
  let count = 0;
  for (;;) {
    const limit = Math.min(batchSize, budget - count);
    if (limit <= 0) return { count, more: true };
    const due = db
      .select({ id: eventSignups.id })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(
        sql`${events.endsAt} < ${at}
          AND ${eventSignups.createdAt} < ${at}
          AND ${eventSignups.guestAccountId} IS NULL
          AND ${eventSignups.email} <> ${DELETED_GUEST_EMAIL}
          AND NOT EXISTS (
            SELECT 1 FROM ${guests}
            WHERE ${guests.restaurantId} = ${events.restaurantId}
              AND lower(${guests.email}) = lower(${eventSignups.email})
          )`,
      )
      .orderBy(asc(eventSignups.id))
      .limit(limit);
    const blanked = await db
      .update(eventSignups)
      .set({
        firstName: DELETED_GUEST_FIRST_NAME,
        lastName: DELETED_GUEST_LAST_NAME,
        email: DELETED_GUEST_EMAIL,
        phone: "",
        notes: null,
        updatedAt: now,
      })
      .where(inArray(eventSignups.id, due))
      .returning({ id: eventSignups.id, eventId: eventSignups.eventId });
    count += blanked.length;
    if (blanked.length > 0) {
      const eventIds = [...new Set(blanked.map((b) => b.eventId))];
      const owners = await db
        .select({ id: events.id, restaurantId: events.restaurantId })
        .from(events)
        .where(inArray(events.id, eventIds));
      const ownerOf = new Map(owners.map((o) => [o.id, o.restaurantId]));
      for (const b of blanked) {
        const restaurantId = ownerOf.get(b.eventId);
        if (restaurantId) countFor(perRestaurant, restaurantId).signups += 1;
      }
    }
    if (blanked.length < limit) return { count, more: false };
  }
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
  const perRestaurant = new Map<string, RestaurantCounts>();
  let anonymised = 0;
  let trimmed = 0;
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
              firstName: guests.firstName,
              lastName: guests.lastName,
              email: guests.email,
              accountId: guests.accountId,
              marketingConsent: guests.marketingConsent,
              subscribed,
            })
            .from(guests)
            .where(and(eq(guests.id, id), due))
            .limit(1)
            .for("update");
          if (!guest) return null;
          // Google keeps the name on the card until it is told, and the cards go now.
          await retireWalletPassesOfGuest(guest.id);
          return {
            restaurantId: guest.restaurantId,
            subscribed: guest.subscribed,
            counts: await anonymiseGuest(tx, guest, now, guest.subscribed),
          };
        });
        if (!done) continue;
        if (done.subscribed) trimmed += 1;
        else anonymised += 1;
        restaurantIds.add(done.restaurantId);
        countFor(perRestaurant, done.restaurantId)[done.subscribed ? "subscribers" : "guests"] += 1;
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

  // After the guests: a signup whose guest row just went is blanked already.
  const signups = await anonymiseSignupsWithoutGuest(cutoff, now, batchSize, maxPerRun, perRestaurant);

  const report: RetentionReport = {
    guests: anonymised,
    subscribers: trimmed,
    restaurants: restaurantIds.size,
    signupsWithoutGuest: signups.count,
    ...totals,
    failed,
    more: more || signups.more,
    cutoff: cutoff.day,
  };

  // One entry per run, by the system, with counts and never a name.
  await recordEvent(
    { system: "cron" },
    {
      action: "guest.retention",
      restaurantId: null,
      organisationId: null,
      summary: retentionSummary(anonymised, signups.count, trimmed),
      meta: { ...report, retentionMonths: GUEST_RETENTION_MONTHS },
    },
  );

  // And one in the activity log of every restaurant the run touched, with
  // that restaurant's counts only (ORG-012).
  if (perRestaurant.size > 0) {
    const owners = await db
      .select({ id: restaurants.id, orgId: restaurants.orgId })
      .from(restaurants)
      .where(inArray(restaurants.id, [...perRestaurant.keys()]));
    const orgOf = new Map(owners.map((o) => [o.id, o.orgId]));
    for (const [restaurantId, counts] of perRestaurant) {
      await recordEvent(
        { system: "cron" },
        {
          action: "guest.retention",
          restaurantId,
          organisationId: orgOf.get(restaurantId) ?? null,
          summary: retentionSummary(counts.guests, counts.signups, counts.subscribers),
          meta: {
            guests: counts.guests,
            subscribers: counts.subscribers,
            signupsWithoutGuest: counts.signups,
            cutoff: cutoff.day,
            retentionMonths: GUEST_RETENTION_MONTHS,
          },
        },
      );
    }
  }

  return report;
}

/** The line of the audit entry. Pure. */
export function retentionSummary(guestCount: number, signupCount = 0, subscriberCount = 0): string {
  if (guestCount === 0 && signupCount === 0 && subscriberCount === 0) {
    return `Aufbewahrungsfrist geprüft: keine Gästedaten älter als ${GUEST_RETENTION_MONTHS} Monate`;
  }
  const n = (value: number) => new Intl.NumberFormat("de-DE").format(value);
  const parts: string[] = [];
  if (guestCount > 0) parts.push(guestCount === 1 ? "1 Gast" : `${n(guestCount)} Gäste`);
  if (signupCount > 0) {
    parts.push(signupCount === 1 ? "1 Anmeldung zu einer Veranstaltung" : `${n(signupCount)} Anmeldungen zu Veranstaltungen`);
  }
  const lines: string[] = [];
  if (parts.length > 0) lines.push(`${parts.join(" und ")} nach ${GUEST_RETENTION_MONTHS} Monaten ohne Besuch anonymisiert`);
  if (subscriberCount > 0) {
    const who = subscriberCount === 1 ? "1 Gast" : `${n(subscriberCount)} Gäste`;
    lines.push(`${who} mit Newsletter nach ${GUEST_RETENTION_MONTHS} Monaten ohne Besuch auf Name, E-Mail-Adresse und Einwilligung gekürzt`);
  }
  return lines.join(", ");
}
