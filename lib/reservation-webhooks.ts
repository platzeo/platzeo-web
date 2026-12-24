/** Which webhooks a new or changed reservation causes. One place for the routes, the series and the job. */
import type { Reservation } from "@/lib/reservation-change";
import type { ReservationCreated } from "@/lib/reservation-create";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";

const STATUS_EVENT: Partial<Record<Reservation["status"], WebhookEvent>> = {
  confirmed: "reservation.confirmed",
  cancelled: "reservation.cancelled",
  seated: "reservation.seated",
  completed: "reservation.completed",
  no_show: "reservation.no_show",
};

export function dispatchCreated({ reservation, guest, isNewGuest }: ReservationCreated): void {
  const { restaurantId } = reservation;
  // The shared walk-in row is not a guest anybody signed up as.
  if (isNewGuest && !isSharedGuestEmail(guest.email)) {
    dispatchWebhook({ restaurantId, event: "guest.created", data: { guest } });
  }
  dispatchWebhook({ restaurantId, event: "reservation.created", data: { reservation, guest } });
}

export function dispatchChanged(before: Reservation, after: Reservation): void {
  const { restaurantId } = after;
  dispatchWebhook({ restaurantId, event: "reservation.updated", data: { reservation: after } });
  const event = before.status === after.status ? undefined : STATUS_EVENT[after.status];
  if (event) dispatchWebhook({ restaurantId, event, data: { reservation: after } });
}
