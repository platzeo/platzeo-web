/**
 * The billing status log (BU-016): one row per change of an organisation's
 * billing status or a restaurant's status, written in the transaction of
 * the change itself.
 *
 * Who writes it, every place a status changes:
 *  - signup, an organisation or restaurant created by the platform or added
 *    by an organisation owner: the first row (`from` null);
 *  - Stripe (webhook, a billing route's sync, the nightly reconcile):
 *    lib/billing/subscription.ts and lib/billing/webhook.ts;
 *  - the hourly cron: an expired trial, a payment 14 days overdue;
 *  - a platform admin: ending an exemption, extending a trial, locking and
 *    unlocking, archiving and restoring, deleting an organisation;
 *  - the restaurant's team: going live, archiving and restoring;
 *  - the nightly removal of unconfirmed sign-ups.
 *
 * A row is written only when the status really changes. The platform
 * overview counts sign-ups and churn from these rows
 * (lib/platform/overview.ts). The rows carry ids and statuses only: no
 * names, no addresses, no people.
 */
import { billingStatusLog } from "@/lib/db/schema";
import type { EventBy } from "@/lib/events/actor";
import type { Tx } from "./state";

export type StatusSubject = "organisation" | "restaurant";

export type StatusCause =
  /** Somebody signed up on the website. */
  | "signup"
  /** A Stripe webhook, or a sync with Stripe after a change on the billing page or at night. */
  | "stripe"
  /** The hourly or nightly job. */
  | "cron"
  /** A platform admin, also when acting inside a restaurant. */
  | "platform_admin"
  /** The organisation's owner or the restaurant's team. */
  | "customer"
  /** The starting row migration 0073 wrote for what existed before the log. */
  | "backfill";

/** The last row of an organisation or restaurant that was deleted. */
export const DELETED_STATUS = "deleted";

export const STATUS_CAUSE_LABELS: Record<StatusCause, string> = {
  signup: "Registrierung",
  stripe: "Stripe",
  cron: "Automatisch (Zeitplan)",
  platform_admin: "Plattform-Admin",
  customer: "Kunde",
  backfill: "Stand bei Beginn des Protokolls",
};

export interface StatusChange {
  subject: StatusSubject;
  orgId: string | null;
  /** For a restaurant row; null for an organisation. */
  restaurantId?: string | null;
  /** null: the first row (created). */
  from: string | null;
  to: string;
  /** An organisation's paused reason. */
  reason?: string | null;
  cause: StatusCause;
  /** When it took effect; now when left out. */
  at?: Date | null;
}

/**
 * Write one row per change whose status differs; rows that change nothing
 * are dropped. Runs in the caller's transaction: if the change rolls back,
 * so does its row. Returns how many rows were written.
 */
export async function logStatusChanges(tx: Tx, changes: readonly StatusChange[]): Promise<number> {
  const rows = changes
    .filter((c) => c.to && c.from !== c.to)
    .map((c) => ({
      subject: c.subject,
      orgId: c.orgId,
      restaurantId: c.subject === "restaurant" ? (c.restaurantId ?? null) : null,
      fromStatus: c.from,
      toStatus: c.to,
      reason: c.reason ?? null,
      cause: c.cause,
      ...(c.at ? { changedAt: c.at } : {}),
    }));
  if (rows.length === 0) return 0;
  await tx.insert(billingStatusLog).values(rows);
  return rows.length;
}

export function logStatusChange(tx: Tx, change: StatusChange): Promise<number> {
  return logStatusChanges(tx, [change]);
}

/** An organisation's billing status, before and after a write. */
export function organisationStatusChange(
  cause: StatusCause,
  orgId: string,
  before: { billingStatus: string } | null,
  after: { billingStatus: string; pausedReason?: string | null },
  at?: Date | null,
): StatusChange {
  return {
    subject: "organisation",
    orgId,
    from: before?.billingStatus ?? null,
    to: after.billingStatus,
    reason: after.billingStatus === "paused" || after.billingStatus === "cancelled" ? (after.pausedReason ?? null) : null,
    cause,
    at,
  };
}

/** A restaurant's status, before and after a write. */
export function restaurantStatusChange(
  cause: StatusCause,
  restaurant: { id: string; orgId: string | null },
  from: string | null,
  to: string,
  at?: Date | null,
): StatusChange {
  return { subject: "restaurant", orgId: restaurant.orgId, restaurantId: restaurant.id, from, to, cause, at };
}

/**
 * What caused a change made through a route, from the context the route
 * authorised: a platform admin (platform-wide, or inside a restaurant by
 * impersonation or support access) or the customer (the organisation's
 * owner, the restaurant's team, its devices and API keys).
 */
export function causeOf(by: EventBy): StatusCause {
  if ("system" in by) return by.system === "stripe" ? "stripe" : "cron";
  if ("actor" in by && "permissions" in by) {
    if ("restaurantId" in by) {
      return by.via === "impersonation" || by.via === "support" ? "platform_admin" : "customer";
    }
    if ("orgId" in by) return by.orgId === null ? "platform_admin" : "customer";
  }
  return "customer";
}
