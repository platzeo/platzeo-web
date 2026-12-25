/** The webhooks of a reservation staff entered. One that changes: `dispatchReservationChange` in lib/webhooks.ts. */
import type { ReservationCreated } from "@/lib/reservation-create";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { dispatchWebhook } from "@/lib/webhooks";

export function dispatchCreated({ reservation, guest, isNewGuest }: ReservationCreated): void {
  const { restaurantId } = reservation;
  // The shared walk-in row is not a guest anybody signed up as.
  if (isNewGuest && !isSharedGuestEmail(guest.email)) {
    dispatchWebhook({ restaurantId, event: "guest.created", data: { guest } });
  }
  dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation, guest } });
}
