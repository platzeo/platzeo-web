/**
 * Whoever talks to Stripe about an attempt, a refund or the card of a payment
 * takes a lease on its row first, and nobody else talks to Stripe about it
 * until the lease is given back or has run out. Staff, the guest's page and
 * the worker, in every process.
 *
 * It is a time stamp in the row and no lock: no transaction stays open while
 * Stripe is asked. What Stripe reports by an event is still written down
 * meanwhile, under the locks of store.ts: a fact is true whoever hears it.
 */
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, paymentAttempts, paymentRefunds } from "@/lib/db/schema";
import { stripeErrorFacts } from "@/lib/stripe-error";
import type { Conn } from "./store";

type Leased = typeof paymentAttempts | typeof paymentRefunds | typeof guestPayments;

/** Longer than a request to Stripe with its timeout and its second try (config.ts). */
const LEASE = sql`date_trunc('milliseconds', now()) + interval '5 minutes'`;

/** Stripe could not be reached or is busy: try again later, nothing is decided. */
export class StripeAway extends Error {
  constructor(cause: unknown) {
    // Not the error itself: it holds the whole answer of Stripe.
    super(stripeErrorFacts(cause) ?? (cause instanceof Error ? cause.message : String(cause)));
    this.name = "StripeAway";
  }
}

/** An error of Stripe or of the way to it means "later". Any other, a refused row for one, is a mistake of ours and stays what it is. */
export const awayIfStripe = (err: unknown): unknown => (stripeErrorFacts(err) ? new StripeAway(err) : err);

/** Somebody else is asking Stripe about it right now. */
export class Busy extends StripeAway {
  constructor() {
    super("somebody else is asking Stripe about it");
    this.name = "Busy";
  }
}

export type Lease = {
  /** The full time again, right before a request that moves money. Fails when the lease has run out. */
  renew: (conn?: Conn) => Promise<void>;
};

/**
 * `waitMs`: how long somebody who waits for the answer waits for the lease.
 * `keepWhenAway`: when Stripe's answer got lost the lease runs out by itself,
 * so that the request has arrived or is dead before the next one is made.
 */
export async function underLease<T>(
  table: Leased,
  id: string,
  run: (lease: Lease) => Promise<T>,
  { waitMs = 0, keepWhenAway = false }: { waitMs?: number; keepWhenAway?: boolean } = {},
): Promise<T> {
  const giveUpAt = Date.now() + waitMs;
  let until = await take(table, id);
  while (!until) {
    if (Date.now() >= giveUpAt) throw new Busy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    until = await take(table, id);
  }
  const lease: Lease = {
    async renew(conn = db) {
      const [row] = await conn
        .update(table)
        .set({ leasedUntil: LEASE })
        .where(and(eq(table.id, id), eq(table.leasedUntil, until!)))
        .returning({ until: table.leasedUntil });
      if (!row) throw new Busy();
      until = row.until;
    },
  };
  let lost = false;
  try {
    return await run(lease);
  } catch (err) {
    lost = keepWhenAway && err instanceof StripeAway;
    throw err;
  } finally {
    if (!lost) {
      await db
        .update(table)
        .set({ leasedUntil: null })
        .where(and(eq(table.id, id), eq(table.leasedUntil, until!)));
    }
  }
}

async function take(table: Leased, id: string): Promise<Date | null> {
  const [row] = await db
    .update(table)
    .set({ leasedUntil: LEASE })
    .where(and(eq(table.id, id), noLease(table)))
    .returning({ until: table.leasedUntil });
  return row?.until ?? null;
}

/** Nobody is talking to Stripe about the row. */
export const noLease = (table: Leased) => or(isNull(table.leasedUntil), lte(table.leasedUntil, sql`now()`));
