/**
 * The day plan: what `reservations.read` shows to somebody who does not hold
 * `reservations.read_all` (the built-in roles service and viewer, decision R4).
 *
 * They see today's reservations, and until 06:00 also yesterday's, because a
 * service that runs past midnight still belongs to the evening before. They
 * see who is coming (the name), not the guest's contact data; that needs
 * `guests.read`.
 */
import { addDaysStr, dateStrInTz, zonedParts } from "@/lib/dates";
import type { Permission } from "./catalogue";

type Can = { can(permission: Permission): boolean };

/** Hour (restaurant time) until which yesterday still counts as "today". */
export const DAY_PLAN_ROLLOVER_HOUR = 6;

export type DateWindow = { from: string; to: string };

/** Pure: the day-plan dates at `now`. */
export function dayPlanWindowAt(now: Date = new Date()): DateWindow {
  const today = dateStrInTz(now);
  const lateNight = zonedParts(now).hour < DAY_PLAN_ROLLOVER_HOUR;
  return { from: lateNight ? addDaysStr(today, -1) : today, to: today };
}

/**
 * The dates the caller may read reservations for. null: no limit.
 * Use it to clamp list queries.
 */
export function reservationWindow(ctx: Can, now: Date = new Date()): DateWindow | null {
  return ctx.can("reservations.read_all") ? null : dayPlanWindowAt(now);
}

/** May the caller see a reservation on `date` (YYYY-MM-DD)? */
export function canSeeReservationDate(ctx: Can, date: string, now: Date = new Date()): boolean {
  const window = reservationWindow(ctx, now);
  return !window || (date >= window.from && date <= window.to);
}

/**
 * Clamp a requested range to what the caller may read. Returns null when
 * nothing of the range is visible.
 */
export function clampToReservationWindow(
  ctx: Can,
  from: string,
  to: string,
  now: Date = new Date(),
): DateWindow | null {
  const window = reservationWindow(ctx, now);
  if (!window) return { from, to };
  const clamped = { from: from > window.from ? from : window.from, to: to < window.to ? to : window.to };
  return clamped.from <= clamped.to ? clamped : null;
}

/**
 * The guest as shown on a reservation. Without `guests.read` only the name
 * (and the id, so lists keep stable keys) is returned.
 */
export function guestOnReservation<G extends { id: string; firstName: string; lastName: string }>(
  ctx: Can,
  guest: G | null,
): G | Pick<G, "id" | "firstName" | "lastName"> | null {
  if (!guest) return null;
  if (ctx.can("guests.read")) return guest;
  return { id: guest.id, firstName: guest.firstName, lastName: guest.lastName };
}
