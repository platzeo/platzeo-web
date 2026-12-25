/**
 * A reservation as a route of the admin answers it. Every route goes through
 * here: the row holds the number that was given with the booking, and that
 * is contact data like the number of the guest. Without `guests.read` it
 * stays on the server.
 */
import type { guests, reservations } from "@/lib/db/schema";
import type { Permission } from "@/lib/permissions/catalogue";
import { guestOnReservation } from "@/lib/permissions/day-plan";
import { withMailFlag } from "@/lib/reservation-guest-mail";

type Can = { can(permission: Permission): boolean };
type Reservation = typeof reservations.$inferSelect;
type Guest = typeof guests.$inferSelect;

/** The columns this person may see. */
export function reservationFields(ctx: Can, reservation: Reservation): Omit<Reservation, "phone"> & { phone?: string | null } {
  const { phone, ...shown } = reservation;
  return ctx.can("guests.read") ? { ...shown, phone } : shown;
}

/** The same with its guest: the name for everybody, the rest with `guests.read`. */
export function reservationAnswer(ctx: Can, reservation: Reservation, guest: Guest | null) {
  return { ...reservationFields(ctx, reservation), guest: withMailFlag(guestOnReservation(ctx, guest), guest) };
}
