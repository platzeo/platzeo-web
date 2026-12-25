/**
 * What a tenant's lifecycle state still allows. authorize() asks here after
 * the permission check, so no route has to know about locks or billing.
 *
 * The billing rules live in lib/billing/gate.ts (decision B8): a paused
 * organisation keeps the admin and the staff app. Only four things close:
 *  - a restaurant locked by the platform: everything, for everybody except
 *    platform staff who entered it;
 *  - a restaurant its organisation archived: every write except looking
 *    after the bookings it still has (confirm, change, cancel) and, for its
 *    owners, the subscription, which belongs to the organisation. Whoever
 *    could read something there before still can; the public API is closed;
 *  - new staff-entered reservations, once the pause is older than 7 days
 *    (`staffCreateBlockedResponse`, for `reservations.create`);
 *  - loyalty writes when the add-on is not booked (B13,
 *    `loyaltyBlockedResponse`): "write" for stamping, corrections, issuing
 *    cards and programme or reward settings, "redeem" for redemptions.
 *
 * Trial end and billing status are not looked at here: a paused or cancelled
 * organisation keeps its admin and its staff app.
 *
 * Because this runs inside authorize() and ctx.require(), every route that
 * asks for one of these permissions is covered, also ones added later; no
 * route calls the billing functions for this itself.
 */
import {
  ARCHIVED_STATUS,
  loyaltyBlockedResponse,
  staffCreateBlockedResponse,
  tenantLockout,
  type LoyaltyAction,
} from "@/lib/billing/gate";
import { READ_PERMISSIONS, type Permission } from "./catalogue";
import type { AccessVia, RestaurantSummary } from "./access";

const LOYALTY_ACTIONS: Partial<Record<Permission, LoyaltyAction>> = {
  "loyalty.stamp": "write",
  "loyalty.adjust": "write",
  "loyalty.cards.issue": "write",
  "loyalty.manage": "write",
  "loyalty.redeem": "redeem",
};

/**
 * Locked by the platform. Archiving does not lift a lock: a restaurant the
 * platform locked and then archived stays closed to its team, and restoring
 * it brings the lock back as the status (finding S2AR-2).
 */
export function tenantLocked(restaurant: Pick<RestaurantSummary, "status" | "statusBeforeArchive">): boolean {
  if (restaurant.status === ARCHIVED_STATUS && restaurant.statusBeforeArchive === "suspended") return true;
  return tenantLockout(restaurant) !== null;
}

/** Platform staff inside a tenant can still look at a locked restaurant. */
export function bypassesLock(via: AccessVia): boolean {
  return via === "impersonation" || via === "support";
}

// ── Archived restaurants ──────────────────────────────────────────

/** Who an owner is here: whoever may manage the subscription (decision B14). */
const OWNER_MARK: Permission = "billing.manage";

/**
 * Looking after the bookings an archived restaurant still has: a guest who
 * booked before it was archived may still come, and somebody has to be able
 * to confirm the request, move it or call it off (findings V2M-A4, FA-4).
 * Each of these permissions is asked for by the change route of its kind of
 * booking. Two of them are shared with a route that enters a new booking or
 * deletes one; those routes ask `archivedBookingRefusal()` themselves.
 * `reservations.create` is not in the list.
 */
const BOOKING_CARE: ReadonlySet<Permission> = new Set<Permission>([
  "reservations.status",
  "reservations.update",
  "reservations.cancel",
  "events.signups.manage",
  "resources.bookings.update",
  // A deposit goes back, and a fee can be due for the last visits.
  "payments.manage",
]);

/**
 * The bookings that exist are worked on from the staff app too, so a tablet
 * can still be paired, locked or removed in an archived restaurant (S2SC-07).
 */
const DEVICE_CARE: ReadonlySet<Permission> = new Set<Permission>(["devices.pair", "devices.manage"]);

/** Guests still have money on its vouchers: it is paid out, and the books are open. */
const VOUCHER_CARE: Permission = "vouchers.manage";

/** The public API (keys and OAuth tokens) stays closed while archived. */
const isApiPermission = (permission: Permission) => permission.startsWith("api.");

/**
 * What an archived restaurant still is for a caller:
 *  - null: not archived, nothing changes;
 *  - "read_only": everybody who holds something that still works there: the
 *    owners, the team and its staff-app devices with what their role reads,
 *    and platform staff inside it. They look at everything their role shows
 *    and change nothing, except the bookings that exist (and, as an owner,
 *    the subscription);
 *  - "closed": an API key, an OAuth token, and a person or device that holds
 *    nothing of the above. Every call is refused with a plain sentence.
 */
export type ArchivedAccess = "read_only" | "closed" | null;

export function archivedAccess(
  restaurant: Pick<RestaurantSummary, "status">,
  via: AccessVia,
  held: ReadonlySet<Permission>,
): ArchivedAccess {
  if (restaurant.status !== ARCHIVED_STATUS) return null;
  if (bypassesLock(via)) return "read_only";
  if (via === "api_key") return "closed";
  for (const permission of held) {
    if (!isApiPermission(permission) && allowedWhileArchived(permission)) return "read_only";
  }
  return "closed";
}

/** May `permission` be used in an archived restaurant by somebody who can open it? */
export function allowedWhileArchived(permission: Permission): boolean {
  // The subscription is the organisation's: an owner whose only restaurant is
  // archived must still be able to change the plan, or to cancel.
  return (
    READ_PERMISSIONS.has(permission) ||
    permission === OWNER_MARK ||
    BOOKING_CARE.has(permission) ||
    permission === VOUCHER_CARE ||
    DEVICE_CARE.has(permission)
  );
}

export const ARCHIVED_CLOSED_MESSAGE =
  "Dieses Restaurant ist archiviert. Es nimmt keine Buchungen mehr an und kann nicht bearbeitet werden. Wiederherstellen kann es die Inhaberin oder der Inhaber.";
export const ARCHIVED_READ_ONLY_MESSAGE =
  "Dieses Restaurant ist archiviert. Bestehende Buchungen können Sie noch bestätigen, ändern und absagen; alles andere lässt sich nur ansehen, bis das Restaurant wiederhergestellt ist.";
export const ARCHIVED_NO_NEW_BOOKING_MESSAGE =
  "Dieses Restaurant ist archiviert. Bestehende Buchungen können Sie noch bestätigen, ändern und absagen; neue lassen sich nicht eintragen und keine löschen.";

function archivedResponse(access: "read_only" | "closed"): Response {
  return Response.json(
    {
      error: access === "closed" ? ARCHIVED_CLOSED_MESSAGE : ARCHIVED_READ_ONLY_MESSAGE,
      code: "RESTAURANT_ARCHIVED",
      readOnly: access === "read_only",
    },
    { status: 403 },
  );
}

/**
 * For the routes that share a permission of BOOKING_CARE but enter a new
 * booking or delete one: the 403 to send while the restaurant is archived,
 * otherwise null. Called after authorize().
 */
export function archivedBookingRefusal(restaurant: Pick<RestaurantSummary, "status">): Response | null {
  if (restaurant.status !== ARCHIVED_STATUS) return null;
  return Response.json(
    { error: ARCHIVED_NO_NEW_BOOKING_MESSAGE, code: "RESTAURANT_ARCHIVED", readOnly: true },
    { status: 403 },
  );
}

/**
 * A 403 response when the tenant's state does not allow `permission` right
 * now, otherwise null. `held` is what the caller holds in the restaurant;
 * without it an archived restaurant is closed.
 */
export async function tenantGate(
  restaurant: RestaurantSummary,
  via: AccessVia,
  permission: Permission,
  held: ReadonlySet<Permission> = new Set(),
): Promise<Response | null> {
  if (tenantLocked(restaurant) && !bypassesLock(via)) {
    return Response.json(
      {
        error: "Dieses Restaurant ist gesperrt. Bitte wenden Sie sich an den Platzeo-Support.",
        code: "TENANT_LOCKED",
      },
      { status: 403 },
    );
  }
  const archived = archivedAccess(restaurant, via, held);
  if (archived === "closed") return archivedResponse("closed");
  if (archived === "read_only" && !allowedWhileArchived(permission)) return archivedResponse("read_only");
  if (permission === "reservations.create") {
    return staffCreateBlockedResponse(restaurant.id);
  }
  const loyaltyAction = LOYALTY_ACTIONS[permission];
  if (loyaltyAction) {
    return loyaltyBlockedResponse(restaurant.id, loyaltyAction);
  }
  return null;
}
