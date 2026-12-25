/**
 * "Who am I, where am I, what may I do": one object for the admin shell, the
 * platform shell and the staff app. The UI hides what is not in
 * `permissions`; the server still decides on every call (authorize.ts).
 */
import type { Permission } from "./catalogue";
import {
  accountPermissions,
  listReachableRestaurants,
  resolveActiveRestaurant,
  resolveBoundAccess,
  type AccessVia,
  type RestaurantAccess,
} from "./access";
import { resolveIdentity, type Identity } from "./identity";
import { roleLabel } from "./roles";
import { readSelection } from "./selection";
import { lockReasonFor } from "@/lib/platform/lock-info";
import type { ActiveSelection } from "./access";
import { allAccountsOf } from "@/lib/payments/account";
import { paymentsConfigured } from "@/lib/payments/config";
import { voucherUse, type VoucherUse } from "@/lib/vouchers/settings";
import {
  allowedWhileArchived,
  archivedAccess,
  bypassesLock,
  tenantLocked,
  type ArchivedAccess,
} from "./tenant";

export type AccessOverview = {
  actor: "session" | "device";
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    /** Account role. Only meaningful above the restaurant. */
    accountRole: string;
    accountRoleLabel: string;
    orgId: string | null;
  };
  /** The active restaurant, or null (see `restaurantState`). */
  restaurant: {
    id: string;
    name: string;
    slug: string;
    status: string;
    /** Locked by the platform: every restaurant call answers 403 TENANT_LOCKED. */
    locked: boolean;
    /** What the platform wrote when it locked the restaurant; null when it is not locked or gave no reason. */
    lockReason: string | null;
    /** False for a stand-alone restaurant: it has no billing state to ask for. */
    hasOrganisation: boolean;
    /**
     * Archived by its organisation: "read_only" for everybody who can still
     * open it (owners, the team and its devices, platform staff inside it):
     * they read what their role shows and can still confirm, change and
     * cancel the bookings that exist. "closed" for a caller who holds nothing
     * that works there. null: not archived.
     */
    archived: ArchivedAccess;
  } | null;
  /**
   * "active": `restaurant` is set. "none": nothing chosen and no membership.
   * "lost": the chosen restaurant is gone or closed to this person.
   */
  restaurantState: "active" | "none" | "lost";
  /** off: guests cannot pay on this server. connected: the organisation has or had a Stripe account. */
  guestPayments: "off" | "available" | "connected";
  /** What there is to do with vouchers in the organisation: they count in all of its restaurants. */
  vouchers: VoucherUse;
  /** Role in the active restaurant: a built-in role key or "custom". */
  role: string | null;
  roleLabel: string | null;
  customRole: { id: string; name: string } | null;
  via: AccessVia | null;
  /**
   * Effective permissions in the active restaurant. In an archived
   * restaurant only what still works there: reading, looking after the
   * bookings that exist and, for an owner, the subscription.
   */
  permissions: Permission[];
  /** Permissions above the restaurant (organisation, platform). */
  accountPermissions: Permission[];
  /** Restaurants this person can switch to. */
  restaurants: Array<{
    id: string;
    name: string;
    slug: string;
    city: string | null;
    role: string;
    roleLabel: string;
    via: "membership" | "organisation";
    /** Taken out of service by its organisation. */
    archived: boolean;
  }>;
  /** Set while a platform account is inside a restaurant. */
  entry: { mode: "admin" | "support"; restaurantId: string; expiresAt: string } | null;
  device: { id: string; name: string } | null;
};

function describeRole(access: RestaurantAccess): string {
  return access.customRole ? access.customRole.name : roleLabel(access.role);
}

function sorted(set: Iterable<Permission>): Permission[] {
  return [...set].sort();
}

export async function overviewFor(
  identity: Identity,
  /** Replaces what the cookies say, for the request that just changed them. */
  selectionOverride?: Partial<ActiveSelection>,
): Promise<AccessOverview | null> {
  if (identity.kind !== "session" && identity.kind !== "device") return null;
  const user = identity.user;

  let access: RestaurantAccess | null = null;
  let restaurantState: AccessOverview["restaurantState"] = "none";
  let entry: AccessOverview["entry"] = null;
  let restaurants: AccessOverview["restaurants"] = [];

  if (identity.kind === "session") {
    const selection = { ...(await readSelection(user.id)), ...selectionOverride };
    const resolved = await resolveActiveRestaurant(user, selection);
    if (resolved.ok) {
      access = resolved.access;
      restaurantState = "active";
      if (
        selection.entry &&
        selection.entry.restaurantId === access.restaurant.id &&
        (access.via === "impersonation" || access.via === "support")
      ) {
        entry = {
          mode: selection.entry.mode,
          restaurantId: selection.entry.restaurantId,
          expiresAt: selection.entry.expiresAt.toISOString(),
        };
      }
    } else {
      restaurantState = resolved.reason;
    }
    restaurants = (await listReachableRestaurants(user)).map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      city: r.city,
      role: r.role,
      roleLabel: r.customRoleName ?? roleLabel(r.role),
      via: r.via,
      archived: r.archived,
    }));
  } else {
    access = await resolveBoundAccess(identity);
    if (!access) return null;
    restaurantState = "active";
    restaurants = [
      {
        id: access.restaurant.id,
        name: access.restaurant.name,
        slug: access.restaurant.slug,
        city: null,
        role: access.role,
        roleLabel: describeRole(access),
        via: "membership",
        archived: access.restaurant.status === "archived",
      },
    ];
  }

  const archived = access ? archivedAccess(access.restaurant, access.via, access.permissions) : null;
  // Only asked for a locked restaurant: the reason the platform gave.
  const lockReason =
    access && tenantLocked(access.restaurant) ? await lockReasonFor(access.restaurant).catch(() => null) : null;
  const usable = !access
    ? []
    : archived === "closed"
      ? []
      : archived === "read_only"
        ? [...access.permissions].filter(allowedWhileArchived)
        : [...access.permissions];

  return {
    actor: identity.kind,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      accountRole: user.role,
      accountRoleLabel: roleLabel(user.role),
      orgId: user.orgId,
    },
    restaurant: access
      ? {
          id: access.restaurant.id,
          name: access.restaurant.name,
          slug: access.restaurant.slug,
          status: access.restaurant.status,
          locked: tenantLocked(access.restaurant) && !bypassesLock(access.via),
          lockReason,
          hasOrganisation: access.restaurant.orgId !== null,
          archived,
        }
      : null,
    restaurantState,
    guestPayments: !paymentsConfigured()
      ? "off"
      : access && (await allAccountsOf(access.restaurant.orgId).catch(() => [])).length > 0
        ? "connected"
        : "available",
    // Better an entry too many than a waiter who cannot redeem.
    vouchers: access ? await voucherUse(access.restaurant).catch(() => "live" as const) : "none",
    role: access?.role ?? null,
    roleLabel: access ? describeRole(access) : null,
    customRole: access?.customRole ?? null,
    via: access?.via ?? null,
    permissions: sorted(usable),
    // A device holds nothing above the restaurant (R8).
    accountPermissions: identity.kind === "session" ? sorted(accountPermissions(user)) : [],
    restaurants,
    entry,
    device: identity.kind === "device" ? { id: identity.deviceId, name: identity.deviceName } : null,
  };
}

/** Overview for the current request, or null when nobody is signed in. */
export async function loadAccessOverview(
  selectionOverride?: Partial<ActiveSelection>,
): Promise<AccessOverview | null> {
  const identity = await resolveIdentity(["session", "device"]);
  if (!identity) return null;
  return overviewFor(identity, selectionOverride);
}
