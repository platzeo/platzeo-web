/**
 * How far the mail queues are behind, for the health route: a mail server
 * that is away, or a cron job that stopped, shows here before a guest calls.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

/** A mail that waits longer than this is late. Most leave within a second. */
export const MAIL_LATE_AFTER_MINUTES = 10;

export type MailBacklog = {
  /** delayed: a mail is late because nothing sends it, not because of its recipient. */
  state: "ok" | "delayed";
  /** Mails that are not sent yet. */
  waiting: number;
  /** Age of the oldest one that is late, else 0. */
  oldestMinutes: number;
};

export async function mailBacklog(now: Date = new Date()): Promise<MailBacklog> {
  // Late through no fault of its recipient: never tried, tried without a
  // mail server to talk to, or not to be built. A full mailbox at the other end is retried for
  // two days and is no reason to alarm anybody, and neither are the mails
  // that wait behind it.
  const result = await db.execute(sql`
    SELECT count(*)::int AS waiting, min(created_at) FILTER (WHERE stuck) AS oldest FROM (
      SELECT o.created_at, (o.attempts = 0 OR o.reason IN ('away', 'broken'))
        AND (o.kind LIKE 'account.%' OR NOT EXISTS (
          SELECT 1 FROM guest_mail_outbox earlier
          WHERE earlier.entity_id = o.entity_id AND earlier.channel = 'mail' AND earlier.status = 'pending' AND earlier.id < o.id
        )) AS stuck
      FROM guest_mail_outbox o WHERE o.status = 'pending' AND o.channel = 'mail'
      UNION ALL
      SELECT created_at, attempts = 0 AS stuck FROM restaurant_mail_outbox WHERE status = 'pending'
    ) queued
  `);
  const [row] = result as unknown as { waiting: number; oldest: string | Date | null }[];
  const age = row?.oldest ? Math.floor((now.getTime() - new Date(row.oldest).getTime()) / 60_000) : 0;
  const late = age >= MAIL_LATE_AFTER_MINUTES;
  return { state: late ? "delayed" : "ok", waiting: row?.waiting ?? 0, oldestMinutes: late ? age : 0 };
}
