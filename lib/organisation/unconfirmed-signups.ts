/**
 * A signup signs in at once and confirms its address afterwards
 * (lib/sign-in-links.ts). One that never confirms it is removed after seven
 * days, so a typo or a made-up address does not hold a restaurant's name
 * and web address for good. The verify mail says so.
 *
 * Only an organisation that never got anywhere goes: none of its accounts
 * confirmed an address, it never had a Stripe customer, and every
 * restaurant is still in setup without a single reservation. Everything
 * that hangs off restaurants, accounts and the organisation goes with them
 * (foreign keys cascade or are set null).
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { DELETED_STATUS, logStatusChanges } from "@/lib/billing/status-log";

export const UNCONFIRMED_SIGNUP_DAYS = 7;

export async function removeUnconfirmedSignups(now: Date = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - UNCONFIRMED_SIGNUP_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db.execute<{ id: string }>(sql`
    select o.id
    from organisations o
    where o.stripe_customer_id is null
      and o.created_at < ${cutoff.toISOString()}::timestamptz
      and exists (select 1 from users u where u.org_id = o.id)
      and not exists (
        select 1 from users u
        where u.org_id = o.id and (u.email_verified_at is not null or u.created_at >= ${cutoff.toISOString()}::timestamptz)
      )
      and not exists (select 1 from restaurants r where r.org_id = o.id and r.status <> 'setup')
      and not exists (
        select 1 from reservations x join restaurants r on r.id = x.restaurant_id where r.org_id = o.id
      )
  `);
  const ids = rows.map((r) => r.id);

  const removed: string[] = [];
  for (const id of ids) {
    try {
      await db.transaction(async (tx) => {
        // The billing status log keeps that they existed and went (BU-016).
        const gone = await tx.execute<{ id: string; status: string }>(
          sql`select id, status::text as status from restaurants where org_id = ${id}`,
        );
        const org = await tx.execute<{ status: string }>(
          sql`select billing_status::text as status from organisations where id = ${id}`,
        );
        await logStatusChanges(tx, [
          ...gone.map((r) => ({
            subject: "restaurant" as const,
            orgId: id,
            restaurantId: r.id,
            from: r.status,
            to: DELETED_STATUS,
            cause: "cron" as const,
            at: now,
          })),
          ...org.map((o) => ({
            subject: "organisation" as const,
            orgId: id,
            from: o.status,
            to: DELETED_STATUS,
            cause: "cron" as const,
            at: now,
          })),
        ]);
        await tx.execute(sql`delete from restaurants where org_id = ${id}`);
        await tx.execute(sql`delete from users where org_id = ${id} and email_verified_at is null`);
        await tx.execute(sql`delete from organisations where id = ${id}`);
      });
      removed.push(id);
    } catch (err) {
      console.error(`[signup] could not remove the unconfirmed signup ${id}:`, err);
    }
  }
  if (removed.length > 0) console.log(`[signup] removed ${removed.length} unconfirmed signup(s)`);
  return removed;
}
