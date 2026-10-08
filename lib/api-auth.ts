/**
 * @deprecated Access is decided by `authorize()` in lib/permissions/authorize.ts.
 *
 * This file used to hold the role helpers (`requireAuth`, `requireRole`,
 * `STAFF_ADMIN_ROLES`, `requirePlatformScope`, …). They are gone: no route may
 * decide access by comparing role names. What is left is a thin wrapper for
 * the one caller that has not moved yet, lib/billing/route-auth.ts. New code
 * must not import from here.
 *
 * To move a caller over:
 *
 *   const ctx = await authorize("billing.manage");   // or "billing.read"
 *   if (ctx instanceof Response) return ctx;
 *   // ctx.user, ctx.restaurantId, ctx.organisationId, ctx.can("billing.read")
 */
import { authorize } from "@/lib/permissions/authorize";

/** @deprecated Use the context `authorize()` returns. */
export type SessionUser = {
  id: string;
  email: string;
  /**
   * The role that applies in the active restaurant: the membership role,
   * `org_owner` for an organisation owner in a restaurant of the
   * organisation, `platform_admin` or `platform_support` for platform staff
   * who entered it, `custom` for a custom role. NOT the account role.
   */
  role: string;
  firstName: string;
  lastName: string;
  restaurantId: string | null;
  authKind?: "session" | "staff_bearer";
  deviceId?: string | null;
};

/** @deprecated A device never holds a permission it may not have; ask `ctx.can()`. */
export function isStaffDeviceIdentity(user: SessionUser): boolean {
  return user.authKind === "staff_bearer";
}

/** @deprecated Kept for its call signature only; the option has no effect. */
export type RestaurantAuthOptions = { allowExpiredTrial?: boolean };

/**
 * @deprecated Use `authorize(permission)`.
 *
 * Resolves the caller and the active restaurant through `authorize()` with
 * the permission every member of a restaurant holds (`settings.read`), so
 * identity, active restaurant, membership and the platform lock are checked
 * exactly as everywhere else. It does NOT check what the caller may do
 * beyond that: the caller of this wrapper has to, and should move to
 * `authorize()` with the permission it really needs.
 */
export async function requireRestaurantAuth(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _options: RestaurantAuthOptions = {},
): Promise<[SessionUser, string, null] | [null, null, Response]> {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return [null, null, ctx];
  return [
    {
      id: ctx.user.id,
      email: ctx.user.email,
      firstName: ctx.user.firstName,
      lastName: ctx.user.lastName,
      role: ctx.role,
      restaurantId: ctx.restaurantId,
      authKind: ctx.actor.kind === "device" ? "staff_bearer" : "session",
      deviceId: ctx.actor.deviceId,
    },
    ctx.restaurantId,
    null,
  ];
}
