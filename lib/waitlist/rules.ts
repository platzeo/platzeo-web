/** The rules of the waitlist that need no database. */
const MINUTE = 60_000;
/** A guest needs at least this long to read a mail and answer. */
export const SHORTEST_OFFER_MINUTES = 10;

export const WAITLIST_OFFER_BOUNDS = { min: 15, max: 1440 } as const;

/**
 * Until when a guest can accept: the time the restaurant set, at most half
 * of what is left until the visit. null: too close to offer anything.
 */
export function offerEnd(visit: Date, offerMinutes: number, now: Date): Date | null {
  const left = (visit.getTime() - now.getTime()) / MINUTE;
  if (left < 2 * SHORTEST_OFFER_MINUTES) return null;
  return new Date(now.getTime() + Math.floor(Math.min(offerMinutes, left / 2)) * MINUTE);
}

/** The start times the guest would take. "HH:MM" compares as text. */
export function inWindow<S extends { time: string }>(slots: readonly S[], entry: { timeFrom: string; timeTo: string }): S[] {
  const from = entry.timeFrom.slice(0, 5);
  const to = entry.timeTo.slice(0, 5);
  return slots.filter((s) => s.time >= from && s.time <= to);
}

/**
 * Which free start to offer: the one nearest to the middle of the guest's
 * window, so that nobody who waits for dinner is offered lunch.
 */
export function bestTime(free: readonly string[], entry: { timeFrom: string; timeTo: string }): string | null {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const middle = (minutes(entry.timeFrom) + minutes(entry.timeTo)) / 2;
  return [...free].sort((a, b) => Math.abs(minutes(a) - middle) - Math.abs(minutes(b) - middle) || a.localeCompare(b))[0] ?? null;
}
