/**
 * How long the event pipeline keeps what it writes, and the job that
 * deletes the rest (GET /api/cron/events?job=prune, nightly).
 *
 * The rule used for the decision: least harmful to a restaurant and its
 * guests. An owner needs enough history to settle a dispute ("who cancelled
 * that table", "who changed the opening hours", "who removed me from the
 * team"); personal data should not be kept for ever.
 *
 *  - Entries that name a guest (reservations, guests, event signups,
 *    activity bookings, loyalty): 12 months. Long enough for a no-show or
 *    chargeback dispute and for one full season to look back on; after that
 *    the entry has no use that would justify keeping a guest's name.
 *  - Sign-ins and failed sign-ins: 90 days. They are only useful while an
 *    incident is fresh, and they say when a person was at work.
 *  - Everything else (settings, tables, team, roles, devices, keys, billing,
 *    platform actions): 24 months. No guest data, and disputes about access
 *    and subscriptions surface late.
 *  - Realtime events: 1 day. They only bridge a reconnect.
 *  - Mail outboxes: 30 days. A mail's content is not kept, only that it went
 *    out or did not.
 *  - Push outbox and deliveries: 7 days. They carry a guest name and are
 *    only read when somebody asks why a notification did not arrive.
 */
import { and, inArray, like, lt, notLike, sql } from "drizzle-orm";
import { attempt } from "@/lib/cron";
import { db } from "@/lib/db";
import { auditLog, realtimeEvents } from "@/lib/db/schema";
import { AREA_RETENTION, type AuditArea, type RetentionClass } from "./catalogue";
import { pruneRestaurantMail } from "./mail/drain";
import { pruneGuestMail } from "./mail/guest-drain";
import { prunePush, PUSH_RETENTION_DAYS } from "./push/drain";

export const RETENTION_DAYS: Record<RetentionClass, number> = {
  guest: 365,
  signin: 90,
  business: 730,
};
export const REALTIME_RETENTION_HOURS = 24;
export { PUSH_RETENTION_DAYS };

function areasOf(kind: RetentionClass): AuditArea[] {
  return (Object.keys(AREA_RETENTION) as AuditArea[]).filter((a) => AREA_RETENTION[a] === kind);
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/** Rows that were deleted; null where it failed. */
export type PruneReport = {
  auditGuest: number | null;
  auditSignin: number | null;
  auditBusiness: number | null;
  realtime: number | null;
  push: number | null;
  /** Rows of the mail outbox to restaurants, sent or given up, after 30 days. */
  restaurantMail: number | null;
  /** The same for the mails to guests. What they said is emptied when they are sent. */
  guestMail: number | null;
};

const deleteCount = (what: string, query: PromiseLike<unknown>): Promise<number | null> =>
  attempt("prune", what, async () => Number(((await query) as { count?: number }).count ?? 0));

/** Delete what is past its retention, one kind after the other whether or not one fails. Safe to run as often as you like. */
export async function pruneEvents(now: Date = new Date()): Promise<PruneReport> {
  const auditGuest = await deleteCount(
    "audit entries about guests",
    db
      .delete(auditLog)
      .where(
        and(inArray(auditLog.area, areasOf("guest")), lt(auditLog.createdAt, daysAgo(now, RETENTION_DAYS.guest))),
      ),
  );
  // Sign-ins live in the "access" area next to longer-lived entries.
  const auditSignin = await deleteCount(
    "sign-ins",
    db
      .delete(auditLog)
      .where(and(like(auditLog.action, "auth.login%"), lt(auditLog.createdAt, daysAgo(now, RETENTION_DAYS.signin)))),
  );
  const auditBusiness = await deleteCount(
    "audit entries of the business",
    db
      .delete(auditLog)
      .where(
        and(
          inArray(auditLog.area, areasOf("business")),
          notLike(auditLog.action, "auth.login%"),
          lt(auditLog.createdAt, daysAgo(now, RETENTION_DAYS.business)),
        ),
      ),
  );
  const realtime = await deleteCount(
    "realtime events",
    db
      .delete(realtimeEvents)
      .where(
        lt(
          realtimeEvents.createdAt,
          sql`${now.toISOString()}::timestamptz - make_interval(hours => ${REALTIME_RETENTION_HOURS})`,
        ),
      ),
  );
  const push = await attempt("prune", "push", () => prunePush(now));
  const restaurantMail = await attempt("prune", "mail to restaurants", () => pruneRestaurantMail(now));
  const guestMail = await attempt("prune", "mail to guests", () => pruneGuestMail(now));
  return { auditGuest, auditSignin, auditBusiness, realtime, push, restaurantMail, guestMail };
}
