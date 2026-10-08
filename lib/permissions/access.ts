/**
 * What a caller may do: which restaurant is active for them and which
 * permissions they hold there, and what they hold above the restaurant.
 *
 * Rules (decisions R1 to R9):
 *  - Inside a restaurant the membership of THAT restaurant counts, with its
 *    built-in role or its custom role. The account role does not.
 *  - An organisation owner has owner rights in every restaurant of the own
 *    organisation, with or without a membership.
 *  - Platform staff get into a restaurant only through a signed, time-limited
 *    entry (entry.ts): platform admins with full rights, support read-only.
 *  - A staff device holds its person's membership permissions, cut down to
 *    the per-device set and the hard device limit. No membership, no access.
 *  - An API key holds its own scopes in its own restaurant.
 *  - An OAuth token holds what its scopes map to, as far as the granting
 *    person still holds it in the token's restaurant.
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { customRoles, restaurants, userRestaurants } from "@/lib/db/schema";
import {
  API_KEY_PERMISSIONS,
  DEVICE_PERMISSIONS,
  OAUTH_PERMISSIONS,
  PERMISSIONS,
  READ_PERMISSIONS,
  RESTAURANT_PERMISSIONS,
  intersect,
  sanitizePermissions,
  type Permission,
} from "./catalogue";
import { restaurantPermissionsOfRole, rolePermissions } from "./roles";
import type { AccountUser, Identity } from "./identity";
import { permissionsOfScopeString } from "./oauth-scopes";

export type RestaurantSummary = {
  id: string;
  name: string;
  slug: string;
  orgId: string | null;
  status: string;
  /**
   * The status an archived restaurant had before. "suspended" means the
   * platform had locked it, and that lock still holds (tenant.ts).
   */
  statusBeforeArchive?: string | null;
};

/** How the caller got into the restaurant. */
export type AccessVia =
  | "membership"
  | "organisation"
  | "impersonation"
  | "support"
  | "api_key";

export type MembershipRow = {
  restaurantId: string;
  role: string;
  customRoleId: string | null;
  customRoleName: string | null;
  customRolePermissions: unknown;
  createdAt: Date;
};

export type RestaurantAccess = {
  restaurant: RestaurantSummary;
  /** Built-in role that applies, or "custom" when a custom role does. */
  role: string;
  customRole: { id: string; name: string } | null;
  via: AccessVia;
  permissions: Set<Permission>;
};

/** A validated platform entry (see entry.ts). */
export type PlatformEntry = {
  restaurantId: string;
  mode: "admin" | "support";
  expiresAt: Date;
};

// ── Pure permission resolution (unit tested) ──────────────────────

const RESTAURANT_SET: ReadonlySet<Permission> = new Set(RESTAURANT_PERMISSIONS);

/** Permissions of a membership: the custom role if one is set, else the role. */
export function membershipPermissions(m: {
  role: string;
  customRoleId: string | null;
  customRolePermissions: unknown;
}): Set<Permission> {
  if (m.customRoleId) {
    // A custom role never reaches organisation or platform scope, whatever
    // ended up in the column.
    return intersect(sanitizePermissions(m.customRolePermissions), RESTAURANT_SET);
  }
  return restaurantPermissionsOfRole(m.role);
}

/** Permissions the account role grants above the restaurant. */
export function accountPermissions(user: Pick<AccountUser, "role" | "orgId">): Set<Permission> {
  const out = new Set<Permission>();
  for (const p of rolePermissions(user.role)) {
    const scope = PERMISSIONS[p].scope;
    if (scope === "restaurant") continue;
    // Organisation permissions need an organisation to apply to.
    if (scope === "organisation" && !user.orgId) continue;
    out.add(p);
  }
  return out;
}

/** What an organisation owner holds inside a restaurant of the organisation. */
export function organisationEntryPermissions(
  user: Pick<AccountUser, "role" | "orgId">,
  restaurantOrgId: string | null,
): Set<Permission> | null {
  if (!user.orgId || !restaurantOrgId || user.orgId !== restaurantOrgId) return null;
  if (!accountPermissions(user).has("org.restaurants.enter")) return null;
  return restaurantPermissionsOfRole(user.role);
}

/** What a platform entry grants, if the account role still allows the mode. */
export function platformEntryPermissions(
  user: Pick<AccountUser, "role" | "orgId">,
  mode: "admin" | "support",
): Set<Permission> | null {
  const held = accountPermissions(user);
  if (mode === "admin") {
    return held.has("platform.impersonate") ? restaurantPermissionsOfRole(user.role) : null;
  }
  if (!held.has("platform.support.enter")) return null;
  return intersect(restaurantPermissionsOfRole(user.role), READ_PERMISSIONS);
}

/** The effective set of a staff device (R8). */
export function devicePermissions(
  member: ReadonlySet<Permission>,
  deviceSet: readonly Permission[] | null,
): Set<Permission> {
  const limited = intersect(member, DEVICE_PERMISSIONS);
  return deviceSet === null ? limited : intersect(limited, new Set(deviceSet));
}

/** The effective set of an API key (R9). */
export function apiKeyPermissions(scopes: readonly Permission[]): Set<Permission> {
  return intersect(intersect(scopes, API_KEY_PERMISSIONS), RESTAURANT_SET);
}

/** The effective set of an OAuth token (R9). */
export function oauthPermissions(
  scope: string,
  granter: ReadonlySet<Permission>,
): Set<Permission> {
  return intersect(intersect(permissionsOfScopeString(scope), OAUTH_PERMISSIONS), granter);
}

// ── Database lookups ──────────────────────────────────────────────

const restaurantColumns = {
  id: restaurants.id,
  name: restaurants.name,
  slug: restaurants.slug,
  orgId: restaurants.orgId,
  status: restaurants.status,
  statusBeforeArchive: restaurants.statusBeforeArchive,
};

export async function loadRestaurantSummary(id: string): Promise<RestaurantSummary | null> {
  if (!isUuid(id)) return null;
  const [row] = await db
    .select(restaurantColumns)
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);
  return row ?? null;
}

/** Memberships of a user, oldest first. The order is the default order (R3). */
export async function loadMemberships(userId: string): Promise<MembershipRow[]> {
  return db
    .select({
      restaurantId: userRestaurants.restaurantId,
      role: userRestaurants.role,
      customRoleId: userRestaurants.customRoleId,
      customRoleName: customRoles.name,
      customRolePermissions: customRoles.permissions,
      createdAt: userRestaurants.createdAt,
    })
    .from(userRestaurants)
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        // A custom role only ever applies in its own restaurant.
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(eq(userRestaurants.userId, userId))
    .orderBy(asc(userRestaurants.createdAt), asc(userRestaurants.restaurantId));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function normaliseMembership(m: MembershipRow): MembershipRow {
  // The join found no custom role in this restaurant: fall back to the role.
  return m.customRoleId && m.customRoleName === null ? { ...m, customRoleId: null } : m;
}

/**
 * Access of a person (not a device) to one restaurant: the union of what the
 * membership, organisation ownership and a platform entry grant. null when
 * none of them applies.
 */
export function personAccess(
  user: AccountUser,
  restaurant: RestaurantSummary,
  membership: MembershipRow | null,
  entry: PlatformEntry | null,
): RestaurantAccess | null {
  const m = membership ? normaliseMembership(membership) : null;
  const fromMembership = m ? membershipPermissions(m) : null;
  const fromOrg = organisationEntryPermissions(user, restaurant.orgId);
  const fromEntry =
    entry && entry.restaurantId === restaurant.id && entry.expiresAt.getTime() > Date.now()
      ? platformEntryPermissions(user, entry.mode)
      : null;

  if (!fromMembership && !fromOrg && !fromEntry) return null;

  const permissions = new Set<Permission>([
    ...(fromMembership ?? []),
    ...(fromOrg ?? []),
    ...(fromEntry ?? []),
  ]);

  // The label names the strongest way in.
  let via: AccessVia;
  let role: string;
  let customRole: RestaurantAccess["customRole"] = null;
  if (fromEntry && entry!.mode === "admin") {
    via = "impersonation";
    role = user.role;
  } else if (fromOrg) {
    via = "organisation";
    role = user.role;
  } else if (m) {
    via = "membership";
    role = m.customRoleId ? "custom" : m.role;
    customRole = m.customRoleId ? { id: m.customRoleId, name: m.customRoleName ?? "" } : null;
  } else {
    via = "support";
    role = user.role;
  }
  return { restaurant, role, customRole, via, permissions };
}

export type ActiveSelection = {
  /** Restaurant chosen with the switcher, already matched to this user. */
  selectedRestaurantId: string | null;
  entry: PlatformEntry | null;
};

export type ActiveResolution =
  | { ok: true; access: RestaurantAccess }
  /** Nothing chosen and no membership to default to. */
  | { ok: false; reason: "none" }
  /** The chosen restaurant is gone or no longer open to this user. */
  | { ok: false; reason: "lost" };

/**
 * The active restaurant of a browser session (R3): the explicit choice if it
 * is still valid, else the oldest membership. A choice that became invalid is
 * NOT replaced by the default: the next write would silently land in another
 * restaurant than the one on screen.
 */
export async function resolveActiveRestaurant(
  user: AccountUser,
  selection: ActiveSelection,
): Promise<ActiveResolution> {
  const memberships = await loadMemberships(user.id);

  const wanted = selection.selectedRestaurantId ?? memberships[0]?.restaurantId ?? null;
  if (!wanted) return { ok: false, reason: "none" };

  const restaurant = await loadRestaurantSummary(wanted);
  const access = restaurant
    ? personAccess(
        user,
        restaurant,
        memberships.find((m) => m.restaurantId === wanted) ?? null,
        selection.entry,
      )
    : null;
  if (!access) return { ok: false, reason: "lost" };
  return { ok: true, access };
}

/**
 * What a person holds in a restaurant other than the active one (membership
 * or organisation ownership). null when they have no way in, or it does not
 * exist: callers answer both the same way.
 */
export async function accessToRestaurant(
  user: AccountUser,
  restaurantId: string,
  entry: PlatformEntry | null = null,
): Promise<RestaurantAccess | null> {
  const restaurant = await loadRestaurantSummary(restaurantId);
  if (!restaurant) return null;
  const memberships = await loadMemberships(user.id);
  return personAccess(
    user,
    restaurant,
    memberships.find((m) => m.restaurantId === restaurant.id) ?? null,
    entry,
  );
}

/** Access of an identity that is bound to one restaurant by itself. */
export async function resolveBoundAccess(
  identity: Exclude<Identity, { kind: "session" }>,
): Promise<RestaurantAccess | null> {
  if (!identity.restaurantId) return null;
  const restaurant = await loadRestaurantSummary(identity.restaurantId);
  if (!restaurant) return null;

  if (identity.kind === "api_key") {
    return {
      restaurant,
      role: "api_key",
      customRole: null,
      via: "api_key",
      permissions: apiKeyPermissions(identity.scopes),
    };
  }

  const memberships = await loadMemberships(identity.user.id);
  const membership = memberships.find((m) => m.restaurantId === restaurant.id) ?? null;

  if (identity.kind === "device") {
    // Membership only: a device never rides on organisation ownership or a
    // platform entry, and it stops the moment its person is removed.
    if (!membership) return null;
    const person = personAccess(identity.user, restaurant, membership, null);
    if (!person) return null;
    const m = normaliseMembership(membership);
    return {
      restaurant,
      role: m.customRoleId ? "custom" : m.role,
      customRole: m.customRoleId ? { id: m.customRoleId, name: m.customRoleName ?? "" } : null,
      via: "membership",
      permissions: devicePermissions(membershipPermissions(m), identity.devicePermissions),
    };
  }

  // OAuth: delegated by a person, so it follows that person's current rights.
  const person = personAccess(identity.user, restaurant, membership, null);
  if (!person) return null;
  return { ...person, permissions: oauthPermissions(identity.scope, person.permissions) };
}

/**
 * Every restaurant a person can open without a platform entry: memberships
 * first (oldest first), then the other restaurants of the own organisation.
 */
export async function listReachableRestaurants(user: AccountUser): Promise<
  Array<{
    id: string;
    name: string;
    slug: string;
    city: string | null;
    role: string;
    customRoleName: string | null;
    via: "membership" | "organisation";
    /** Taken out of service by its organisation; the switcher says so. */
    archived: boolean;
  }>
> {
  const memberRows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      slug: restaurants.slug,
      city: restaurants.city,
      orgId: restaurants.orgId,
      status: restaurants.status,
      role: userRestaurants.role,
      customRoleName: customRoles.name,
    })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(restaurants.id, userRestaurants.restaurantId))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(eq(userRestaurants.userId, user.id))
    .orderBy(asc(userRestaurants.createdAt), asc(userRestaurants.restaurantId));

  const ownsOrg = !!user.orgId && accountPermissions(user).has("org.restaurants.enter");
  const out = memberRows.map((r) => {
    const viaOrg = ownsOrg && r.orgId === user.orgId;
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      city: r.city,
      role: viaOrg ? user.role : r.customRoleName ? "custom" : r.role,
      customRoleName: viaOrg ? null : r.customRoleName,
      via: viaOrg ? ("organisation" as const) : ("membership" as const),
      archived: r.status === "archived",
    };
  });

  if (ownsOrg) {
    const seen = new Set(out.map((r) => r.id));
    const orgRows = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        slug: restaurants.slug,
        city: restaurants.city,
        status: restaurants.status,
      })
      .from(restaurants)
      .where(eq(restaurants.orgId, user.orgId!))
      .orderBy(asc(restaurants.createdAt), asc(restaurants.id));
    for (const r of orgRows) {
      if (seen.has(r.id)) continue;
      out.push({
        id: r.id,
        name: r.name,
        slug: r.slug,
        city: r.city,
        role: user.role,
        customRoleName: null,
        via: "organisation",
        archived: r.status === "archived",
      });
    }
  }
  return out;
}
