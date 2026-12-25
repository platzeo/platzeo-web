/**
 * Mail to the restaurant: which mails exist, which setting switches each one,
 * and which events of the pipeline cause one.
 *
 * A restaurant is told by mail what guests do online: a request that needs
 * confirming, a reservation, a cancellation, an event sign-up, an activity
 * booking. Never what its own staff enter: they know.
 *
 * No database imports here, so the settings form can use the types.
 */
import type { ActorKind, AuditAction } from "../catalogue";
import type { Change } from "../diff";

export const RESTAURANT_MAIL_KINDS = [
  "reservation.request",
  "reservation.confirmed",
  "reservation.cancelled",
  "reservation.changed",
  /** The guest asks for a change that needs a yes. */
  "reservation.change_requested",
  /** A table is free that fits somebody on the waitlist. */
  "waitlist.fits",
  /** The nightly job left dates of a regular out, or found them no table. */
  "series.gaps",
  "event.signup",
  "event.signup.cancelled",
  "resource.booking",
  "resource.booking.cancelled",
  /** The restaurant said yes and the guest did not pay in time: the place is free again. */
  "booking.unpaid",
  "summary.daily",
  // To the owner, whatever the settings say: it is about money and a deadline.
  "payment.dispute",
  "payment.refund_failed",
  "payment.fee_due",
  /** A buyer withdrew from the purchase of a voucher: the money is due within 14 days. */
  "payment.withdrawal",
] as const;

export type RestaurantMailKind = (typeof RESTAURANT_MAIL_KINDS)[number];

export const goesToOwner = (kind: string) => kind.startsWith("payment.");

/** What a mutation point (or the rule below) asks the pipeline to queue. */
export type MailRequest = {
  kind: RestaurantMailKind;
  /** The reservation, sign-up or activity booking. */
  entityId: string;
  /** Added to the key when one entity can cause the same kind twice (a change). */
  dedupe?: string;
  /** Ids and dates only, never names or contact data. */
  payload?: Record<string, unknown>;
};

export function mailDedupeKey(request: Pick<MailRequest, "kind" | "entityId" | "dedupe">): string {
  return [request.kind, request.entityId, request.dedupe].filter(Boolean).join(":").slice(0, 160);
}

// ── Settings ──────────────────────────────────────────────────────

export type NewReservationMode = "each" | "daily" | "off";

export type NotificationSettings = {
  /** Up to three addresses. Empty: the restaurant's own address, else its owners. */
  recipients: string[];
  newRequest: boolean;
  newReservation: NewReservationMode;
  guestCancellation: boolean;
  eventSignup: boolean;
  activityBooking: boolean;
};

export const MAX_NOTIFICATION_RECIPIENTS = 3;

/**
 * What a restaurant gets without ever opening the settings. Everything is
 * on: a restaurant that hears too much switches a mail off in a minute, one
 * that never hears about a request loses the guest.
 */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  recipients: [],
  newRequest: true,
  newReservation: "each",
  guestCancellation: true,
  eventSignup: true,
  activityBooking: true,
};

/**
 * Whether a mail of this kind is wanted.
 *
 * A cancellation of a sign-up or an activity booking also needs the mail
 * about new ones to be on: a restaurant that does not hear about sign-ups
 * does not want to hear that one of them is gone. A cancelled table is
 * different, it frees a table whatever the restaurant was told before.
 */
export function wantsMail(kind: RestaurantMailKind, settings: NotificationSettings): boolean {
  switch (kind) {
    case "reservation.request":
    // All wait for the restaurant to do something, as a request does.
    case "reservation.change_requested":
    case "waitlist.fits":
    case "series.gaps":
    case "booking.unpaid":
      return settings.newRequest;
    case "reservation.confirmed":
      return settings.newReservation === "each";
    case "reservation.cancelled":
    case "reservation.changed":
      return settings.guestCancellation;
    case "event.signup":
      return settings.eventSignup;
    case "event.signup.cancelled":
      return settings.guestCancellation && settings.eventSignup;
    case "resource.booking":
      return settings.activityBooking;
    case "resource.booking.cancelled":
      return settings.guestCancellation && settings.activityBooking;
    case "summary.daily":
      return settings.newReservation === "daily";
    case "payment.dispute":
    case "payment.refund_failed":
    case "payment.fee_due":
    case "payment.withdrawal":
      return true;
  }
}

// ── From an event to a mail ───────────────────────────────────────

/**
 * The mail an event causes when the mutation point did not say (`mail` left
 * out of the event). Only what a guest did, and only sign-ups and activity
 * bookings: reservations name their mail themselves (lib/events/
 * reservations.ts), because whether a new one is a request, a confirmed
 * reservation or still waiting for its e-mail confirmation is not visible
 * from the action alone.
 */
export function mailForEvent(
  event: { action: AuditAction; entity?: { id?: string | null } | null; changes?: readonly Change[] },
  actorKind: ActorKind,
): MailRequest | null {
  if (actorKind !== "guest") return null;
  const entityId = event.entity?.id;
  if (!entityId) return null;

  switch (event.action) {
    case "event.signup.created":
      return { kind: "event.signup", entityId };
    case "event.signup.updated":
      // The manage link can do one thing: cancel.
      return (event.changes ?? []).some((c) => c.field === "status" && c.to === "cancelled")
        ? { kind: "event.signup.cancelled", entityId }
        : null;
    case "resource.booking.created":
      return { kind: "resource.booking", entityId };
    case "resource.booking.cancelled":
      return { kind: "resource.booking.cancelled", entityId };
    default:
      return null;
  }
}
