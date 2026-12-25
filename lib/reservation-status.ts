/**
 * The statuses of a reservation and which may follow which. One place for
 * the server (PATCH /api/admin/reservations/[id] enforces it) and for the
 * admin's reservation drawer (it offers exactly these steps). No imports:
 * used by client components.
 */

export const RESERVATION_STATUSES = [
  "pending",
  "confirmed",
  "seated",
  "completed",
  "cancelled",
  "no_show",
] as const;

export type ReservationStatusName = (typeof RESERVATION_STATUSES)[number];

/**
 * Which status may follow which. The forward steps are the life of a
 * reservation; the backward ones exist so a mis-tap can be taken back
 * (seated by mistake, completed too early, cancelled or marked as no-show
 * wrongly). Everything else is refused: a completed visit does not become a
 * request again.
 */
export const ALLOWED_TRANSITIONS: Record<ReservationStatusName, readonly ReservationStatusName[]> = {
  pending: ["confirmed", "cancelled", "seated"],
  confirmed: ["seated", "cancelled", "no_show", "pending"],
  seated: ["completed", "confirmed"],
  completed: ["seated"],
  cancelled: ["confirmed", "pending"],
  no_show: ["confirmed", "seated"],
};

/**
 * A request the restaurant declined is stored as `cancelled`, but it never
 * was a reservation and the guest was told "no". Its only way back is to an
 * open request again (the guest is told so); from there it is confirmed like
 * any other request. Turning it straight into a confirmed reservation is
 * refused: nobody ever said yes to it.
 */
const DECLINED_TRANSITIONS: readonly ReservationStatusName[] = ["pending"];

/** The statuses that may follow `status`. `declined`: see above. */
export function allowedNextStatuses(
  status: ReservationStatusName,
  declined = false,
): readonly ReservationStatusName[] {
  return status === "cancelled" && declined ? DECLINED_TRANSITIONS : ALLOWED_TRANSITIONS[status];
}

export function canChangeStatus(
  from: ReservationStatusName,
  to: ReservationStatusName,
  declined = false,
): boolean {
  return from === to || allowedNextStatuses(from, declined).includes(to);
}

export const RESERVATION_STATUS_LABEL: Record<ReservationStatusName, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "No-Show",
};

/** What a declined request is called instead of "Storniert". */
export const DECLINED_LABEL = "Abgelehnt";

/** A table offered to somebody on the waitlist, instead of a request. */
export const OFFERED_LABEL = "Angeboten";

/** What a pending reservation is called while its guest is still paying. */
export const AWAITS_PAYMENT_LABEL = "Wartet auf Zahlung";

/** The word for a reservation where its status alone would say the wrong thing. */
export function specialStatusLabel(r: { declined?: boolean; offeredUntil?: string | Date | null; waitingFor?: string | null }): string | undefined {
  if (r.waitingFor === "payment") return AWAITS_PAYMENT_LABEL;
  if (r.offeredUntil) return OFFERED_LABEL;
  return r.declined ? DECLINED_LABEL : undefined;
}

/** The name of a status as staff read it; a declined request is "Abgelehnt". */
export function reservationStatusLabel(status: ReservationStatusName, declined = false): string {
  return status === "cancelled" && declined ? DECLINED_LABEL : RESERVATION_STATUS_LABEL[status];
}
