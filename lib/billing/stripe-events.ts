/**
 * The event log of the Stripe webhook: stores every event, lets each take
 * effect once and tells an old event from a new one. It knows nothing about
 * plans, packs or guest payments; the caller passes the handler in.
 *
 * Every key starts with the Stripe account an event belongs to: '' for
 * platzeo's own account, `acct_…` for a connected one.
 *
 * Status of an event (`stripe_events.status`):
 *   processed  took effect
 *   ignored    nothing to do
 *   waiting    names a payment that is not recorded yet (`waiting_for`)
 *   failed     listed on the platform's billing page, can be replayed
 *
 * An event that waits goes through `waiting` -> `failed` (nothing found after
 * a day, so a human looks at it) -> `ignored` (processed again and still
 * nothing found). It never goes back, so it is listed once. When the payment
 * turns up, `settleWaitingEvents` closes it at whatever stage it is.
 */
import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { stripeEvents, stripeObjects } from "@/lib/db/schema";
import { stripeErrorFacts } from "@/lib/stripe-error";
import { PermanentBillingError } from "./errors";
import type { Tx } from "./state";
import type { BillingEffect } from "./subscription";
import { addDays } from "./time";

/** `account_id` of platzeo's own Stripe account. */
export const PLATFORM_ACCOUNT = "";

/** How long an event waits for its payment before a human should look. */
const WAITING_DAYS = 1;

/** The account an event happened on. */
export function accountOf(event: Stripe.Event): string {
  return event.account ?? PLATFORM_ACCOUNT;
}

export interface Handled {
  /** False: nothing to do for this event (recorded as `ignored`). */
  handled: boolean;
  note?: string;
  effects: BillingEffect[];
  /** The payment this event needs is not recorded yet. */
  waiting?: {
    /** What `settleWaitingEvents` is called with once it is. */
    key: string;
    /** For the platform's billing page (German), if it never is. */
    overdue: string;
  };
}

export const ignored = (note: string): Handled => ({ handled: false, note, effects: [] });
export const done = (effects: BillingEffect[] = [], note?: string): Handled => ({
  handled: true,
  note,
  effects,
});

export type EventOutcome =
  | { kind: "duplicate" }
  | { kind: "ok"; status: "processed" | "ignored" | "waiting"; effects: BillingEffect[] }
  | { kind: "failed"; permanent: boolean; attempts: number; message: string; error?: unknown };

/**
 * Run `handler` for an event unless it already took effect, and record the
 * result, all in one transaction. Throws only when the log itself cannot be
 * written.
 *
 * `recheck` is the cron looking at an event that has waited long enough; it
 * leaves an event alone that no longer waits.
 */
export async function runStripeEvent(
  event: Stripe.Event,
  handler: (tx: Tx) => Promise<Handled>,
  opts: { recheck?: boolean } = {},
): Promise<EventOutcome> {
  const accountId = accountOf(event);
  const objectId = (event.data.object as { id?: string }).id ?? null;
  const thisEvent = and(eq(stripeEvents.accountId, accountId), eq(stripeEvents.id, event.id));

  return db.transaction(async (tx): Promise<EventOutcome> => {
    // The upsert takes the row lock: a concurrent delivery of the same
    // event waits here and then sees the first one's result.
    const [row] = await tx
      .insert(stripeEvents)
      .values({
        accountId,
        id: event.id,
        type: event.type,
        created: new Date(event.created * 1000),
        objectId: objectId ? objectId.slice(0, 255) : null,
        status: "processing",
        attempts: 1,
      })
      .onConflictDoUpdate({
        target: [stripeEvents.accountId, stripeEvents.id],
        set: { attempts: sql`${stripeEvents.attempts} + 1` },
      })
      .returning({
        status: stripeEvents.status,
        waitingFor: stripeEvents.waitingFor,
        attempts: stripeEvents.attempts,
        inserted: sql<boolean>`(xmax = 0)`,
      });
    if (opts.recheck) {
      if (row.status !== "waiting") return { kind: "duplicate" };
    } else if (!row.inserted && ["processed", "ignored", "waiting"].includes(row.status)) {
      return { kind: "duplicate" };
    }

    const fail = async (message: string, permanent: boolean, error?: unknown): Promise<EventOutcome> => {
      await tx
        .update(stripeEvents)
        .set({
          status: "failed",
          error: message.slice(0, 2000),
          processedAt: new Date(),
          payload: event as unknown as Record<string, unknown>,
        })
        .where(thisEvent);
      return { kind: "failed", permanent, attempts: row.attempts, message, error };
    };

    let result: Handled;
    try {
      // Savepoint: a failing handler rolls back its own writes, the log row stays.
      result = await tx.transaction((sp) => handler(sp));
    } catch (err) {
      return fail(errorMessage(err), err instanceof PermanentBillingError, err);
    }

    if (result.waiting && row.waitingFor == null) {
      await tx
        .update(stripeEvents)
        .set({
          status: "waiting",
          waitingFor: result.waiting.key,
          error: null,
          processedAt: null,
          payload: event as unknown as Record<string, unknown>,
        })
        .where(thisEvent);
      return { kind: "ok", status: "waiting", effects: result.effects };
    }
    if (result.waiting && row.status === "waiting") return fail(result.waiting.overdue, true);

    const status = result.handled ? "processed" : "ignored";
    await tx
      .update(stripeEvents)
      .set({ status, error: result.note ?? null, processedAt: new Date(), payload: null })
      .where(thisEvent);
    // Effects of an event that still waits went out the first time.
    return { kind: "ok", status, effects: result.waiting ? [] : result.effects };
  });
}

/** For the log, the event's row and the alert. An error of Stripe is reduced to its facts (lib/stripe-error.ts). */
export function errorMessage(err: unknown): string {
  return stripeErrorFacts(err) ?? (err instanceof Error ? err.message : String(err));
}

/**
 * What these events waited for is recorded and their content is applied:
 * close them. Call it with the payment locked, so no event can start waiting
 * for it any more.
 */
export async function settleWaitingEvents(tx: Tx, accountId: string, key: string): Promise<void> {
  const rows = tx
    .select({ id: stripeEvents.id })
    .from(stripeEvents)
    .where(
      and(
        eq(stripeEvents.accountId, accountId),
        eq(stripeEvents.waitingFor, key),
        inArray(stripeEvents.status, ["waiting", "failed"]),
      ),
    )
    // A row somebody else holds is being processed again right now and may
    // wait for the payment this transaction has locked. That run, or the
    // next recheck, finds the purchase and closes the event itself.
    .for("update", { skipLocked: true });
  await tx
    .update(stripeEvents)
    .set({ status: "processed", error: null, processedAt: new Date(), payload: null })
    .where(and(eq(stripeEvents.accountId, accountId), inArray(stripeEvents.id, rows)));
}

/** Events of our own account or of the connected ones that have waited for a day, oldest first. */
export async function overdueWaitingEvents(now: Date, of: "platform" | "connected"): Promise<Stripe.Event[]> {
  const rows = await db
    .select({ payload: stripeEvents.payload })
    .from(stripeEvents)
    .where(
      and(
        eq(stripeEvents.status, "waiting"),
        of === "platform" ? eq(stripeEvents.accountId, PLATFORM_ACCOUNT) : ne(stripeEvents.accountId, PLATFORM_ACCOUNT),
        lte(stripeEvents.receivedAt, addDays(now, -WAITING_DAYS)),
      ),
    )
    .orderBy(asc(stripeEvents.receivedAt), asc(stripeEvents.id));
  return rows.flatMap((r) => (r.payload ? [r.payload as Stripe.Event] : []));
}

/**
 * Take note of an event for an object unless a newer one was already applied.
 * True: go ahead. One statement, so two events at the same time cannot both
 * be the newest.
 */
export async function claimNewest(
  tx: Tx,
  args: { accountId: string; objectId: string; kind: string; orgId: string | null; at: Date; type: string },
): Promise<boolean> {
  const values = {
    accountId: args.accountId,
    objectId: args.objectId,
    kind: args.kind,
    orgId: args.orgId,
    lastEventCreated: args.at,
    lastEventType: args.type,
  };
  const rows = await tx
    .insert(stripeObjects)
    .values(values)
    .onConflictDoUpdate({
      target: [stripeObjects.accountId, stripeObjects.objectId],
      set: { ...values, updatedAt: new Date() },
      setWhere: lte(stripeObjects.lastEventCreated, args.at),
    })
    .returning({ objectId: stripeObjects.objectId });
  return rows.length > 0;
}
