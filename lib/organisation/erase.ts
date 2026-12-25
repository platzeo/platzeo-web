/**
 * Deleting an organisation with everything in it (S3PR-06): what a platform
 * admin does when a customer asks for the deletion of their data (AGB § 18).
 *
 * In one transaction:
 *  - the organisation row is locked, and the deletion is refused while a
 *    Stripe subscription is live (the subscription would keep charging a
 *    customer Platzeo no longer knows) or when the typed name does not match;
 *  - the activity log of its restaurants and of the organisation goes (it
 *    names guests and staff);
 *  - its restaurants go, and with them, through the foreign keys, tables,
 *    areas, shifts, guests, reservations, loyalty programmes and cards,
 *    events and sign-ups, activities and bookings, webhooks, API keys,
 *    devices, invitations and memberships;
 *  - the accounts that belonged only to this organisation go: its own users
 *    and members of its restaurants that have no membership left anywhere
 *    and no other organisation. Platform accounts are never deleted. Their
 *    account-level log entries (sign-ins) go too; an entry in another
 *    organisation's restaurant stays, as that restaurant's own record;
 *  - the organisation row goes, with its billing periods, usage, credit
 *    ledger and billing notifications;
 *  - one entry is written to the platform log: who deleted which id, and
 *    how many rows of each kind. No name, no address, nothing about a guest.
 *
 * What guests have paid stays, without a restaurant, a guest or a name: it
 * holds amounts and ids of Stripe, and a dispute can still come (0079).
 *
 * Uploaded pictures (`public/uploads/<restaurant id>/`) are removed after
 * the commit. The Stripe customer, if any, stays at Stripe: its invoices
 * are the seller's records (retention duty), and nothing here calls Stripe.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { and, count, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  auditLog,
  guests,
  organisations,
  loyaltyCards,
  loyaltyPrograms,
  paymentAccounts,
  reservations,
  restaurants,
  userRestaurants,
  users,
  vouchers,
} from "@/lib/db/schema";
import { resolveBillingState } from "@/lib/billing/state";
import { DELETED_STATUS, causeOf, logStatusChanges } from "@/lib/billing/status-log";
import { recordEvent, type EventBy } from "@/lib/events";
import { whatIsOpen } from "@/lib/payments/account";
import { heldOn } from "@/lib/vouchers/ledger";
import { leaveWallets, scheduleEmptyingWallets } from "@/lib/loyalty/wallet-retire";
import { forgetRestaurants } from "@/lib/vouchers/people";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accounts above the restaurant that are Platzeo's own, never a customer's. */
const PLATFORM_ROLES = ["platform_admin", "platform_support"] as const;

export type EraseCounts = {
  restaurants: number;
  users: number;
  guests: number;
  reservations: number;
};

export type EraseResult =
  | { ok: true; counts: EraseCounts }
  | { ok: false; reason: "not_found" | "subscription" | "payments" | "vouchers" | "name" };

/** The typed confirmation: the organisation's name, ignoring surrounding spaces only. */
export function confirmsName(typed: unknown, name: string): boolean {
  return typeof typed === "string" && typed.trim() !== "" && typed.trim() === name.trim();
}

export async function eraseOrganisation(
  by: EventBy,
  orgId: string,
  typedName: unknown,
): Promise<EraseResult> {
  const result = await db.transaction(async (tx) => {
    const [org] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
    if (!org) return { ok: false as const, reason: "not_found" as const };
    if (resolveBillingState(org).hasLiveSubscription) {
      return { ok: false as const, reason: "subscription" as const };
    }
    // Cards on file, deposits, refunds under way: money that belongs to
    // somebody needs the reservation it is about.
    const accounts = await tx.select({ id: paymentAccounts.id }).from(paymentAccounts).where(eq(paymentAccounts.orgId, orgId));
    for (const account of accounts) {
      if (await whatIsOpen(account.id, tx)) return { ok: false as const, reason: "payments" as const };
    }
    // Those sold over the counter have no payment.
    if ((await heldOn(tx, eq(vouchers.orgId, orgId))).cents > 0) return { ok: false as const, reason: "vouchers" as const };
    if (!confirmsName(typedName, org.name)) return { ok: false as const, reason: "name" as const };

    const ownRestaurants = await tx
      .select({ id: restaurants.id, status: restaurants.status })
      .from(restaurants)
      .where(eq(restaurants.orgId, orgId));
    const restaurantIds = ownRestaurants.map((r) => r.id);

    // Who could go with it: the organisation's own accounts and the members
    // of its restaurants. Decided after the restaurants are gone.
    const memberIds =
      restaurantIds.length > 0
        ? (
            await tx
              .selectDistinct({ id: userRestaurants.userId })
              .from(userRestaurants)
              .where(inArray(userRestaurants.restaurantId, restaurantIds))
          ).map((r) => r.id)
        : [];
    const ownIds = (await tx.select({ id: users.id }).from(users).where(eq(users.orgId, orgId))).map((r) => r.id);
    const candidates = [...new Set([...memberIds, ...ownIds])];

    const [guestCount] =
      restaurantIds.length > 0
        ? await tx.select({ n: count() }).from(guests).where(inArray(guests.restaurantId, restaurantIds))
        : [{ n: 0 }];
    const [reservationCount] =
      restaurantIds.length > 0
        ? await tx.select({ n: count() }).from(reservations).where(inArray(reservations.restaurantId, restaurantIds))
        : [{ n: 0 }];

    // The log names guests and staff. It has no foreign keys, so it goes by hand.
    await tx
      .delete(auditLog)
      .where(
        restaurantIds.length > 0
          ? or(eq(auditLog.organisationId, orgId), inArray(auditLog.restaurantId, restaurantIds))
          : eq(auditLog.organisationId, orgId),
      );
    if (restaurantIds.length > 0) {
      await forgetRestaurants(tx, restaurantIds);
      // The cards go with the restaurants; the names on their passes would stay.
      await leaveWallets(
        tx,
        inArray(
          loyaltyCards.programId,
          tx.select({ id: loyaltyPrograms.id }).from(loyaltyPrograms).where(inArray(loyaltyPrograms.restaurantId, restaurantIds)),
        ),
      );
      await tx.delete(restaurants).where(inArray(restaurants.id, restaurantIds));
    }

    // Accounts with nothing left: no membership anywhere, and no other
    // organisation. Platform accounts stay whatever they were members of.
    let deletedUsers = 0;
    if (candidates.length > 0) {
      const gone = await tx
        .delete(users)
        .where(
          and(
            inArray(users.id, candidates),
            notInArray(users.role, [...PLATFORM_ROLES]),
            or(isNull(users.orgId), eq(users.orgId, orgId)),
            sql`not exists (select 1 from ${userRestaurants} where ${userRestaurants.userId} = ${users.id})`,
          ),
        )
        .returning({ id: users.id });
      deletedUsers = gone.length;
      const goneIds = gone.map((u) => u.id);
      if (goneIds.length > 0) {
        // What these people did outside any restaurant and organisation
        // (sign-ins, their own account) goes with them. The log is
        // append-only, so entries are deleted, never rewritten. An entry in
        // another organisation's restaurant (an invitation they declined
        // there) is that restaurant's record and stays.
        await tx
          .delete(auditLog)
          .where(
            and(inArray(auditLog.actorUserId, goneIds), isNull(auditLog.restaurantId), isNull(auditLog.organisationId)),
          );
      }
    }

    await tx.delete(organisations).where(eq(organisations.id, orgId));
    // The billing status log keeps ids and statuses only, so it stays (BU-016).
    const cause = causeOf(by);
    const now = new Date();
    await logStatusChanges(tx, [
      ...ownRestaurants.map((r) => ({
        subject: "restaurant" as const,
        orgId,
        restaurantId: r.id,
        from: r.status,
        to: DELETED_STATUS,
        cause,
        at: now,
      })),
      { subject: "organisation", orgId, from: org.billingStatus, to: DELETED_STATUS, cause, at: now },
    ]);

    const counts: EraseCounts = {
      restaurants: restaurantIds.length,
      users: deletedUsers,
      guests: Number(guestCount?.n ?? 0),
      reservations: Number(reservationCount?.n ?? 0),
    };
    // The platform log keeps that it happened and how much, nothing more.
    await recordEvent(
      by,
      {
        action: "platform.organisation.deleted",
        restaurantId: null,
        organisationId: orgId,
        entity: { type: "organisation", id: orgId, label: null },
        summary:
          `Organisation mit allen Daten gelöscht: ${counts.restaurants} Restaurant(s), ` +
          `${counts.users} Konto/Konten, ${counts.guests} Gäste, ${counts.reservations} Reservierungen`,
        meta: { ...counts, erased: true },
        realtime: false,
      },
      tx,
    );
    return { ok: true as const, counts, restaurantIds };
  });

  if (!result.ok) return result;
  scheduleEmptyingWallets();
  await removeUploads(result.restaurantIds);
  return { ok: true, counts: result.counts };
}

/** The upload folders of deleted restaurants. A failure is logged, never thrown: the rows are gone. */
async function removeUploads(restaurantIds: string[]): Promise<void> {
  const root = path.join(process.cwd(), "public", "uploads");
  for (const id of restaurantIds) {
    if (!UUID_RE.test(id)) continue;
    try {
      await rm(path.join(root, id), { recursive: true, force: true });
    } catch (err) {
      console.error("[organisation] could not remove the uploads of a deleted restaurant:", id, err);
    }
  }
}
