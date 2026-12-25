/**
 * The restaurant calls an event off: it leaves the booking page, frees the
 * tables it blocked, every sign-up is cancelled and told, and everybody who
 * paid gets the money back. All of it is written down in one transaction;
 * the refunds go to Stripe afterwards, one by one (lib/payments/work.ts),
 * and `refundsOf` says how far they are and which did not get through.
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { bookingLock } from "@/lib/availability";
import { db } from "@/lib/db";
import { eventSignups, events, guestPayments, paymentRefunds } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, type EventBy } from "@/lib/events";
import { queueSignupMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { paymentAfterCancel } from "@/lib/payments/follow";
import { lockLivePayment, stillOwed } from "@/lib/payments/store";
import { dispatchSignup } from "@/lib/webhooks";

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
      if (payment) await paymentAfterCancel(tx, payment, { late: false, byGuest: false, declined: false, now });
      if (!known.includes(signup) || !signup.email.includes("@") || isPlaceholderEmail(signup.email)) continue;
      await queueSignupMail(tx, "event.cancelled", restaurantId, event, { ...signup, updatedAt: now }, { now });
      guestsNotified++;
    }
    const [off] = await tx
      .update(events)
      .set({ cancelledAt: now, published: false, signupEnabled: false, blockEnabled: false, updatedAt: now })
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
  /** Guests who had paid, and how many of them have it back or on its way from Stripe. */
  total: number;
  done: number;
  /** Did not get through. Staff send it again or give it back another way. */
  failed: { paymentId: string; name: string; amount: number; refunded: number }[];
};

export async function refundsOf(eventId: string): Promise<RefundProgress> {
  const rows = await db
    .select({ payment: guestPayments, signup: eventSignups })
    .from(eventSignups)
    .innerJoin(guestPayments, and(eq(guestPayments.subjectType, "signup"), eq(guestPayments.subjectId, eventSignups.id)))
    .where(eq(eventSignups.eventId, eventId))
    .orderBy(asc(eventSignups.lastName), asc(eventSignups.createdAt));
  const paid = rows.filter((r) => r.payment.paid > 0);
  if (paid.length === 0) return { total: 0, done: 0, failed: [] };
  const refunds = await db.select().from(paymentRefunds).where(inArray(paymentRefunds.paymentId, paid.map((r) => r.payment.id)));
  const progress: RefundProgress = { total: paid.length, done: 0, failed: [] };
  for (const { payment, signup } of paid) {
    const mine = refunds.filter((r) => r.paymentId === payment.id);
    const owed = mine.filter((r) => stillOwed(r, mine));
    if (owed.length > 0) {
      const name = `${signup.firstName} ${signup.lastName}`.trim();
      progress.failed.push({ paymentId: payment.id, name, amount: payment.paid - payment.refunded, refunded: payment.refunded });
    } else if (payment.refunded >= payment.paid && mine.every((r) => r.state !== "requested")) progress.done++;
  }
  return progress;
}
