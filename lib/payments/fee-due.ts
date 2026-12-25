/** Whether a fee may be charged, and how long the guest has when the bank declines. Pure. */

/** Nobody came, or the guest cancelled too late. In time or by the restaurant, the payment has ended. */
export const feeIsDue = (payment: { status: string }, reservation: { status: string } | null) =>
  (reservation?.status === "no_show" || reservation?.status === "cancelled") &&
  (payment.status === "secured" || payment.status === "paid");

/** A guest whose bank declined a fee can finish it for this long. */
const WAIT_FOR_GUEST_DAYS = 7;
export const guestHasUntil = (from: Date) => new Date(from.getTime() + WAIT_FOR_GUEST_DAYS * 86_400_000);
