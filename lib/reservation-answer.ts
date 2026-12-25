/**
 * A reservation as a route of the admin answers it. Every route goes through
 * here: the row holds the number that was given with the booking, and that
 * is contact data like the number of the guest. Without `guests.read` it
 * stays on the server.
 */
import type { guests, reservations } from "@/lib/db/schema";
import { guestsShown } from "@/lib/guests/shown";
import type { RestaurantContext } from "@/lib/permissions/authorize";

type Reservation = typeof reservations.$inferSelect;
type Guest = typeof guests.$inferSelect;

/** The columns this person may see. */
export function reservationFields(ctx: Pick<RestaurantContext, "can">, reservation: Reservation): Omit<Reservation, "phone"> & { phone?: string | null } {
  const { phone, ...shown } = reservation;
  return ctx.can("guests.read") ? { ...shown, phone } : shown;
}

/**
 * For a list: takes its guests, whose history is read in one query, and
 * returns the function that answers one reservation with its guest
 * (lib/guests/shown.ts).
 */
export async function reservationAnswers(ctx: RestaurantContext, people: (Guest | null)[]) {
  const shown = await guestsShown(ctx, people);
  return (reservation: Reservation, guest: Guest | null) => ({ ...reservationFields(ctx, reservation), guest: shown(guest) });
}

export const reservationAnswer = async (ctx: RestaurantContext, reservation: Reservation, guest: Guest | null) =>
  (await reservationAnswers(ctx, [guest]))(reservation, guest);
