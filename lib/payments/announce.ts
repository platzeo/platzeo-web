/** The webhooks about a payment, sent after the commit that recorded it. */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { eventSignups, guestPayments, guests } from "@/lib/db/schema";
import { loggable } from "@/lib/stripe-error";
import type { WebhookEvent } from "@/lib/webhook-payloads";
import { dispatchWebhook } from "@/lib/webhooks";

type PaymentEvent = Extract<WebhookEvent, `payment.${string}`>;

/** What to do once the transaction is through. */
export type AfterCommit = Array<() => void>;

/** `cents`: what this event is about, which can be a part of the payment. */
export function announce(after: AfterCommit, event: PaymentEvent, paymentId: string, cents: number): void {
  after.push(() => {
    void send(event, paymentId, cents).catch((err) => console.error(`[payments] webhook ${event}:`, loggable(err)));
  });
}

async function send(event: PaymentEvent, paymentId: string, amount: number): Promise<void> {
  const [row] = await db
    .select({ payment: guestPayments, guest: guests, signup: eventSignups })
    .from(guestPayments)
    .leftJoin(guests, eq(guests.id, guestPayments.guestId))
    // A sign-up has a name and an address of its own and no guest record.
    .leftJoin(eventSignups, and(eq(guestPayments.subjectType, "signup"), eq(eventSignups.id, guestPayments.subjectId)))
    .where(eq(guestPayments.id, paymentId));
  if (row?.payment.restaurantId) {
    dispatchWebhook({ restaurantId: row.payment.restaurantId, event, data: { payment: row.payment, amount, guest: row.guest ?? (row.signup && { ...row.signup, id: null }) } });
  }
}

/** A transaction whose `after` runs once it is committed. */
export async function andThen<T>(run: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], after: AfterCommit) => Promise<T>): Promise<T> {
  const after: AfterCommit = [];
  const result = await db.transaction((tx) => {
    after.length = 0;
    return run(tx, after);
  });
  for (const go of after) go();
  return result;
}
