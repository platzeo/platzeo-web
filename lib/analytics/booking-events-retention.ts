/**
 * How long the booking form's usage statistics (table `booking_events`) are
 * kept, and the nightly step that deletes older ones (MF-02, owner's
 * decision 2026-10-12: no consent banner, deleted after 13 months).
 *
 * Thirteen months: the analytics page looks back at most a year
 * (MAX_ANALYTICS_DAYS), and one more month lets a restaurant compare a month
 * with the same month a year before. Counted in calendar months back from
 * the moment the job runs, as the guest retention counts its 36 months.
 *
 * Wired into GET /api/cron/events?job=prune.
 */
import { lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookingEvents } from "@/lib/db/schema";

export const BOOKING_EVENTS_RETENTION_MONTHS = 13;

/** Events created before this instant are past their retention. */
export function bookingEventsCutoff(now: Date = new Date()): Date {
  const at = new Date(now.getTime());
  at.setUTCMonth(at.getUTCMonth() - BOOKING_EVENTS_RETENTION_MONTHS);
  return at;
}

/** Delete the events past their retention. Returns how many went. Safe to run as often as you like. */
export async function pruneBookingEvents(now: Date = new Date()): Promise<number> {
  const result = (await db.delete(bookingEvents).where(lt(bookingEvents.createdAt, bookingEventsCutoff(now)))) as {
    count?: number;
  };
  return Number(result.count ?? 0);
}
