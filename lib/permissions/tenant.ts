/**
 * What a tenant's lifecycle state still allows. authorize() asks here after
 * the permission check, so no route has to know about locks or billing.
 *
 * The billing rules live in lib/billing/gate.ts (decision B8): a paused
 * organisation keeps the admin and the staff app. Only three things close:
 *  - a restaurant locked by the platform: everything, for everybody except
 *    platform staff who entered it;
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
  loyaltyBlockedResponse,
  staffCreateBlockedResponse,
  tenantLockout,
  type LoyaltyAction,
} from "@/lib/billing/gate";
import type { Permission } from "./catalogue";
import type { AccessVia, RestaurantSummary } from "./access";

const LOYALTY_ACTIONS: Partial<Record<Permission, LoyaltyAction>> = {
  "loyalty.stamp": "write",
  "loyalty.adjust": "write",
  "loyalty.cards.issue": "write",
  "loyalty.manage": "write",
  "loyalty.redeem": "redeem",
};

export function tenantLocked(restaurant: Pick<RestaurantSummary, "status">): boolean {
  return tenantLockout(restaurant) !== null;
}

/** Platform staff inside a tenant can still look at a locked restaurant. */
export function bypassesLock(via: AccessVia): boolean {
  return via === "impersonation" || via === "support";
}

/**
 * A 403 response when the tenant's state does not allow `permission` right
 * now, otherwise null.
 */
export async function tenantGate(
  restaurant: RestaurantSummary,
  via: AccessVia,
  permission: Permission,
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
  if (permission === "reservations.create") {
    return staffCreateBlockedResponse(restaurant.id);
  }
  const loyaltyAction = LOYALTY_ACTIONS[permission];
  if (loyaltyAction) {
    return loyaltyBlockedResponse(restaurant.id, loyaltyAction);
  }
  return null;
}
