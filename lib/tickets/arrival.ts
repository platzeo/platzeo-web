/** "Ist da": the code of a sign-up was read at the door, or somebody ticked the party off. */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { recordEvent, shortGuestName, type EventBy } from "@/lib/events";
import { paymentOf } from "@/lib/payments/store";

type Signup = typeof eventSignups.$inferSelect;
type Event = typeof events.$inferSelect;

/** A code counts from so long before the event until so long after it. */
const AROUND_MS = 12 * 3_600_000;

export type Arrival =
  | { ok: true; signup: Signup; event: Event; /** The code was used before, at this moment. */ already: Date | null }
  | { ok: false; reason: "unknown" }
  | { ok: false; reason: "cancelled" | "unpaid" | "refunded" | "other_day"; signup: Signup; event: Event };

/** `byCode`: read at the door, so it has to be the right evening and the money still there. Ticked off by hand, staff know. */
export async function setArrived(
  restaurantId: string,
  signupId: string,
  arrived: boolean,
  by: EventBy,
  { byCode = false, now = new Date() }: { byCode?: boolean; now?: Date } = {},
): Promise<Arrival> {
  return db.transaction(async (tx): Promise<Arrival> => {
    const [found] = await tx
      .select({ signup: eventSignups, event: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(and(eq(eventSignups.id, signupId), eq(events.restaurantId, restaurantId)))
      // Two people read the same code at once: the second one is told.
      .for("update", { of: eventSignups });
    if (!found) return { ok: false, reason: "unknown" };
    const { signup, event } = found;
    if (signup.status === "cancelled") return { ok: false, reason: "cancelled", signup, event };
    if (signup.status === "pending" && signup.waitingFor === "payment") return { ok: false, reason: "unpaid", signup, event };
    if (arrived && byCode && (now.getTime() < event.startsAt.getTime() - AROUND_MS || now.getTime() > event.endsAt.getTime() + AROUND_MS)) {
      return { ok: false, reason: "other_day", signup, event };
    }
    if (arrived && byCode) {
      const payment = await paymentOf("signup", signup.id, tx);
      if (payment?.kind === "ticket" && payment.paid > 0 && payment.refunded >= payment.paid) return { ok: false, reason: "refunded", signup, event };
    }
    if (arrived === (signup.arrivedAt !== null)) return { ok: true, signup, event, already: signup.arrivedAt };
    const [row] = await tx
      .update(eventSignups)
      .set({ arrivedAt: arrived ? now : null })
      .where(eq(eventSignups.id, signup.id))
      .returning();
    await recordEvent(
      by,
      {
        action: arrived ? "event.signup.arrived" : "event.signup.not_arrived",
        restaurantId,
        entity: { type: "event_signup", id: row.id, label: `${shortGuestName(row)}, ${event.title}` },
      },
      tx,
    );
    return { ok: true, signup: row, event, already: null };
  });
}
