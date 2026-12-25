/**
 * The restaurant calls an event off: it leaves the booking page, frees the
 * tables it blocked, every sign-up is cancelled and told, and everybody who
 * paid gets the money back. All of it is written down in one transaction;
 * the refunds go to Stripe afterwards, one by one (lib/payments/work.ts),
 * and `refundsOf` says how far they are and which did not get through.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { bookingLock } from "@/lib/availability";
import { db } from "@/lib/db";
import { eventSignups, events, guestPayments, paymentDisputes, paymentRefunds } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, type EventBy } from "@/lib/events";
import { queueSignupMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { paymentAfterCancel } from "@/lib/payments/follow";
import { lockLivePayment, mostToReturn } from "@/lib/payments/store";
import { dispatchSignup } from "@/lib/webhooks";
import { onlyTheRestaurant } from "./cancel";

type Event = typeof events.$inferSelect;

export type CalledOff = { event: Event; signups: number; persons: number; guestsNotified: number };

/** Null: there is no such event, or it is over or called off already. */
export async function callOffEvent(restaurantId: string, seen: Event, by: EventBy, now: Date = new Date()): Promise<CalledOff | null> {
  const result = await db.transaction(async (tx) => {
    // Nobody signs up meanwhile.
    await tx.execute(bookingLock(restaurantId, seen.id, dateStrInTz(seen.startsAt)));
    const [event] = await tx.select().from(events).where(and(eq(events.id, seen.id), eq(events.restaurantId, restaurantId))).for("update");
    if (!event || event.cancelledAt || event.endsAt <= now) return null;
    const signups = await tx
      .select()
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, event.id), ne(eventSignups.status, "cancelled")))
      .orderBy(asc(eventSignups.id))
      .for("update");
    // Whoever is paying right now has heard of nothing yet: their money goes
    // back when it arrives.
    const known = signups.filter((s) => s.waitingFor !== "payment");
    if (signups.length > 0) {
      await tx
        .update(eventSignups)
        .set({ status: "cancelled", waitingFor: null, updatedAt: now })
        .where(inArray(eventSignups.id, signups.map((s) => s.id)));
    }
    let guestsNotified = 0;
    for (const signup of signups) {
      const payment = await lockLivePayment(tx, "signup", signup.id);
      if (payment && (await mostToReturn(tx, payment.id)) > 0) onlyTheRestaurant(by);
      if (payment) await paymentAfterCancel(tx, payment, { late: false, byGuest: false, declined: false, now });
      if (!known.includes(signup) || !signup.email.includes("@") || isPlaceholderEmail(signup.email)) continue;
      await queueSignupMail(tx, "event.cancelled", restaurantId, event, { ...signup, updatedAt: now }, { now });
      guestsNotified++;
    }
    const [off] = await tx
      .update(events)
      // The clock of the refunds written above: `refundsOf` tells them from earlier ones by it.
      .set({ cancelledAt: sql`now()`, published: false, signupEnabled: false, blockEnabled: false, updatedAt: now })
      .where(eq(events.id, event.id))
      .returning();
    const persons = known.reduce((sum, s) => sum + s.partySize, 0);
    await recordEvent(
      by,
      {
        action: "event.cancelled",
        restaurantId,
        entity: { type: "event", id: event.id, label: event.title },
        meta: { signupsCancelled: known.length, personsCancelled: persons, guestsNotified },
      },
      tx,
    );
    return { event: off, known, persons, guestsNotified };
  });
  if (!result) return null;
  const { event, known, persons, guestsNotified } = result;
  for (const signup of known) dispatchSignup(restaurantId, event, signup, { ...signup, status: "cancelled" });
  return { event, signups: known.length, persons, guestsNotified };
}

export type RefundProgress = {
  /** Guests who get money back because of it, and with how many that is settled: sent by Stripe, or lost to a dispute, which is with the guest too. */
  total: number;
  done: number;
  /** Did not get through. Staff send it again or give it back another way. */
  failed: { paymentId: string; name: string; amount: number; refunded: number }[];
};

/** Of an event that was called off. Money that stayed after a late cancellation before that is not its business. */
export async function refundsOf(eventId: string): Promise<RefundProgress> {
  const rows = await db
    .select({ payment: guestPayments, signup: eventSignups, off: events.cancelledAt })
    .from(eventSignups)
    .innerJoin(events, eq(events.id, eventSignups.eventId))
    .innerJoin(guestPayments, and(eq(guestPayments.subjectType, "signup"), eq(guestPayments.subjectId, eventSignups.id)))
    .where(eq(eventSignups.eventId, eventId))
    .orderBy(asc(eventSignups.lastName), asc(eventSignups.createdAt));
  const paid = rows.filter((r) => r.payment.paid > 0);
  const progress: RefundProgress = { total: 0, done: 0, failed: [] };
  if (paid.length === 0) return progress;
  const ids = paid.map((r) => r.payment.id);
  const [refunds, disputes] = await Promise.all([
    db.select().from(paymentRefunds).where(inArray(paymentRefunds.paymentId, ids)),
    db.select().from(paymentDisputes).where(and(inArray(paymentDisputes.paymentId, ids), eq(paymentDisputes.state, "lost"))),
  ]);
  for (const { payment, signup, off } of paid) {
    const mine = refunds.filter((r) => r.paymentId === payment.id);
    if (!off || !mine.some((r) => r.createdAt >= off)) continue;
    progress.total++;
    const lost = disputes.filter((d) => d.paymentId === payment.id).reduce((sum, d) => sum + d.amount, 0);
    const left = payment.paid - payment.refunded - lost;
    if (left <= 0 && (lost > 0 || mine.every((r) => r.state !== "requested"))) progress.done++;
    else if (left > 0) {
      const name = `${signup.firstName} ${signup.lastName}`.trim();
      progress.failed.push({ paymentId: payment.id, name, amount: left, refunded: payment.refunded });
    }
  }
  return progress;
}
