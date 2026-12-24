/**
 * When a guest may change a reservation online. Pure, so the page, the API
 * and the account agree.
 */
import { manageLinkExpired, reservationStart } from "@/lib/manage-links";

export type ChangeRefusal = "CHANGE_NOT_ALLOWED" | "CHANGE_TOO_LATE" | "CHANGE_HAS_PAYMENT";

export type ChangeWish = { date: string; time: string; partySize: number };

/** The last moment for a change: so many hours before the visit begins. */
export function changeDeadline(startsAt: Date, hours: number): Date {
  return new Date(startsAt.getTime() - Math.max(0, hours) * 3_600_000);
}

export function changeRefusal(
  reservation: { status: string; date: string; time: string; offeredUntil?: Date | null },
  restaurant: { guestChangeHours: number },
  now: Date,
  /**
   * The address is not confirmed yet, or money is attached to the
   * reservation. Fewer guests at the same time are welcome until it begins.
   */
  state: { awaitingGuest?: boolean; hasPayment?: boolean; fewerOnly?: boolean } = {},
): ChangeRefusal | null {
  if (reservation.status !== "pending" && reservation.status !== "confirmed") return "CHANGE_NOT_ALLOWED";
  if (reservation.offeredUntil || state.awaitingGuest) return "CHANGE_NOT_ALLOWED";
  const startsAt = reservationStart(reservation);
  if (manageLinkExpired(startsAt, now)) return "CHANGE_NOT_ALLOWED";
  if (now > changeDeadline(startsAt, state.fewerOnly ? 0 : restaurant.guestChangeHours)) return "CHANGE_TOO_LATE";
  if (state.hasPayment) return "CHANGE_HAS_PAYMENT";
  return null;
}
