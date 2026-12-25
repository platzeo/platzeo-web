/**
 * A group above the online maximum asked for a table, or a guest for a
 * change (`guestAsked`, lib/guest-change), and the restaurant says yes. Where no-show protection asks for a card or a deposit, the
 * reservation then waits for it: the guest gets a link and has the time the
 * restaurant set (`guarantee_pay_hours`), never past the visit. Not done in
 * time, the table is free again and both sides hear of it
 * (settle-reservation.ts).
 *
 * Called by changeReservationIn, whoever says yes: the admin, the staff app,
 * the API or an assistant. Asks Stripe nothing, because locks are held.
 */
import { eq } from "drizzle-orm";
import { guests, restaurants, type reservations } from "@/lib/db/schema";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { queueReservationMail } from "@/lib/events/mail/guest-queue";
import { reservationLabel } from "@/lib/events/reservations";
import { guestLangOf } from "@/lib/guest-language";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { reservationStart } from "@/lib/manage-links";
import { paymentAccountOf } from "./account";
import { canCharge } from "./account-state";
import { holdForPayment, type Guarantee } from "./booking";
import { paymentsConfigured } from "./config";
import { guaranteeFor } from "./guarantee";
import { LIVE_PAYMENTS, paymentOfReservation } from "./store";
import { byRestaurant } from "./subjects";

type Reservation = typeof reservations.$inferSelect;

/** Less time than this is no time to pay: the yes counts as it is. */
const SHORTEST_MS = 15 * 60_000;

/** Until when a guest can pay: the hours the restaurant gives, at the latest until it begins. Null: too close. */
export function payUntil(start: Date, hours: number, now: Date): Date | null {
  const until = new Date(Math.min(now.getTime() + hours * 3_600_000, start.getTime()));
  return until.getTime() - now.getTime() < SHORTEST_MS ? null : until;
}

export type Invitation = { guarantee: Guarantee; until: Date };

type Yes = { by: EventBy; now: Date; guestAsked?: boolean };

/**
 * What the guest is asked for after this yes, or null. A request is asked
 * once: who brings back one that was not paid wants it without. A change is
 * asked while no card and no deposit is there, whatever was before.
 */
export async function invitationFor(tx: Tx, before: Reservation, next: Reservation, { by, now, guestAsked }: Yes): Promise<Invitation | null> {
  if (!paymentsConfigured() || !byRestaurant(by)) return null;
  if (!guestAsked && (before.waitingFor !== "request" || before.source !== "online")) return null;
  const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.id, before.restaurantId));
  if (!restaurant || (!guestAsked && next.partySize <= restaurant.maxPartySize)) return null;
  const earlier = await paymentOfReservation(before.id, tx);
  if (earlier && (!guestAsked || (LIVE_PAYMENTS as readonly string[]).includes(earlier.status))) return null;
  const until = payUntil(reservationStart(next), restaurant.guaranteePayHours, now);
  const lang = guestLangOf(before, restaurant.bookingLanguage);
  const terms = guaranteeFor(restaurant, { date: next.date, time: next.time, partySize: next.partySize, request: false, lang }, now);
  const account = terms && until && (await paymentAccountOf(restaurant.orgId, tx));
  if (!account) return null;
  const [guest] = await tx.select({ email: guests.email }).from(guests).where(eq(guests.id, before.guestId));
  if (!guest || isPlaceholderEmail(guest.email)) return null;
  return { guarantee: { terms, account, usable: canCharge(account) }, until };
}

/** Written with the change of the reservation, which now waits for the payment. */
export async function invite(tx: Tx, invitation: Invitation, reservation: Reservation, { by, now, guestAsked }: Yes): Promise<void> {
  await holdForPayment(tx, { reservation, guarantee: invitation.guarantee, invitedUntil: invitation.until, now });
  // The account takes nothing at the moment: confirmed without, and the row says so.
  if (!invitation.guarantee.usable) return;
  await queueReservationMail(tx, "reservation.invited", reservation, { moment: reservation.updatedAt, change: guestAsked, now });
  const [guest = null] = await tx.select().from(guests).where(eq(guests.id, reservation.guestId));
  await recordEvent(
    by,
    {
      action: "reservation.invited",
      restaurantId: reservation.restaurantId,
      entity: { type: "reservation", id: reservation.id, label: reservationLabel(reservation, guest) },
      realtime: { date: reservation.date },
    },
    tx,
  );
}
