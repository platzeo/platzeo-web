/** What seven.io says about a text later on: it arrived, or it did not. */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestMailOutbox, guests, reservations } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { guestMailName } from "@/lib/events/mail/guest-kinds";
import { reservationLabel } from "@/lib/events/reservations";
import { messageIdOf } from "./build";
import { settleText } from "./credits";

/** ACCEPTED, TRANSMITTED and BUFFERED are on the way; UNKNOWN says nothing either way. */
const FINAL: Record<string, "delivered" | "undelivered"> = {
  DELIVERED: "delivered",
  NOTDELIVERED: "undelivered",
  EXPIRED: "undelivered",
  REJECTED: "undelivered",
  FAILED: "undelivered",
};

/**
 * Notes a delivery report. The text is known by the id we sent along, which
 * was written down before the request: a report may come before the answer
 * to it, after an answer that got lost, or when the outbox is emptied. The
 * first final word counts and stays with the entry in the ledger.
 */
export function noteDelivery(report: { foreignId: string; status: string }): Promise<"noted" | "ignored"> {
  const delivery = FINAL[report.status.toUpperCase()];
  const id = messageIdOf(report.foreignId);
  if (!delivery || !id) return Promise.resolve("ignored");
  return db.transaction(async (tx) => {
    const [noted] = await tx
      .update(guestMailOutbox)
      .set({ delivery })
      .where(
        and(
          eq(guestMailOutbox.id, id),
          eq(guestMailOutbox.channel, "sms"),
          eq(guestMailOutbox.status, "sent"),
          isNull(guestMailOutbox.delivery),
        ),
      )
      .returning({ id: guestMailOutbox.id });
    if (!noted) {
      const [other] = await tx.select({ id: guestMailOutbox.id }).from(guestMailOutbox).where(eq(guestMailOutbox.id, id));
      if (other) return "ignored";
    }
    const taken = await settleText(tx, id, delivery);
    if (!taken) return "ignored";
    if (delivery === "delivered") return "noted";
    const [about] = taken.reservationId
      ? await tx
          .select({ reservation: reservations, guest: guests })
          .from(reservations)
          .innerJoin(guests, eq(guests.id, reservations.guestId))
          .where(eq(reservations.id, taken.reservationId))
          .limit(1)
      : [];
    if (about) {
      const label = reservationLabel(about.reservation, about.guest);
      await recordEvent(
        { system: "cron" },
        {
          action: "reservation.sms_failed",
          restaurantId: about.reservation.restaurantId,
          entity: { type: "reservation", id: about.reservation.id, label },
          summary: `SMS „${guestMailName(taken.note ?? "")}“ nicht zugestellt: ${label}`,
          meta: { sms: taken.note },
          realtime: { date: about.reservation.date },
        },
        tx,
      );
    }
    return "noted";
  });
}
