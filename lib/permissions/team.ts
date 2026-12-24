/**
 * Guard rails for everything that hands out or takes away access inside a
 * restaurant (decision R7 and R8). Used by the restaurant-level team and role
 * routes and by the platform routes that manage memberships.
 *
 *  - Nobody grants a permission they do not hold.
 *  - Nobody changes or removes a member who holds more than they do.
 *  - The last owner of a restaurant cannot be removed or demoted.
 *  - Custom roles hold restaurant-scope permissions only.
 *  - Removing a member ends their staff-app devices for that restaurant.
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  customRoles,
  oauthTokens,
  calendarFeeds,
  staffDevices,
  staffLoginTokens,
  userRestaurants,
} from "@/lib/db/schema";
import {
  isPermission,
  isRestaurantPermission,
  missingFrom,
  type Permission,
  type RestaurantPermission,
} from "./catalogue";
import { membershipPermissions } from "./access";
import {
  BUILT_IN_ROLES,
  MEMBERSHIP_ROLES,
  isMembershipRole,
  restaurantPermissionsOfRole,
  type MembershipRole,
} from "./roles";
import { STAFF_APP_CLIENT_ID } from "./identity";
import { removePushTokensOfMember } from "@/lib/events/push/tokens";
import { noteDeviceSessionsOfLeaver } from "./ended-device-sessions";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Conn = typeof db | Tx;

/** The role that marks an owner. Kept in one place; routes never name it. */
export const OWNER_ROLE: MembershipRole = "restaurant_owner";

/** Role of a new member when the invitation names none. */
export const DEFAULT_MEMBER_ROLE: MembershipRole = "host";

/** Role a membership falls back to when it points at a custom role. */
export const CUSTOM_ROLE_BASE: MembershipRole = "viewer";

// ── Responses ─────────────────────────────────────────────────────

export function cannotGrant(missing: readonly Permission[]): Response {
  return Response.json(
    {
      error: "Sie können keine Berechtigungen vergeben, die Sie selbst nicht haben.",
      code: "CANNOT_GRANT",
      missing,
    },
    { status: 403 },
  );
}

export function cannotManageMember(): Response {
  return Response.json(
    {
      error: "Diese Person hat mehr Rechte als Sie. Sie können ihren Zugang nicht ändern.",
      code: "CANNOT_MANAGE_MEMBER",
    },
    { status: 403 },
  );
}

export function lastOwner(): Response {
  return Response.json(
    {
      error:
        "Jedes Restaurant braucht mindestens eine Inhaberin oder einen Inhaber. Bitte geben Sie zuerst einer anderen Person die Inhaberrolle.",
      code: "LAST_OWNER",
    },
    { status: 409 },
  );
}

export function roleNameTaken(): Response {
  return Response.json(
    { error: "Eine Rolle mit diesem Namen gibt es bereits.", code: "ROLE_NAME_TAKEN" },
    { status: 409 },
  );
}

export const customRoleNameSchema = z.string().trim().min(1, "Name ist erforderlich").max(100);
export const customRoleDescriptionSchema = z.string().trim().max(500);

// ── Permission sets ───────────────────────────────────────────────

export type RoleChoice =
  | { kind: "builtin"; role: MembershipRole }
  | { kind: "custom"; customRoleId: string; name: string; permissions: RestaurantPermission[] };

export function permissionsOfChoice(choice: RoleChoice): Set<Permission> {
  return choice.kind === "builtin"
    ? restaurantPermissionsOfRole(choice.role)
    : new Set<Permission>(choice.permissions);
}

/** Columns to write to `user_restaurants` for a role choice. */
export function membershipColumns(choice: RoleChoice): {
  role: MembershipRole;
  customRoleId: string | null;
} {
  return choice.kind === "builtin"
    ? { role: choice.role, customRoleId: null }
    : { role: CUSTOM_ROLE_BASE, customRoleId: choice.customRoleId };
}

/**
 * Reads `{ role }` or `{ customRoleId }` from a request body and resolves it
 * for one restaurant. A custom role of another restaurant does not exist
 * here. Returns a 400 response for anything invalid.
 */
export async function resolveRoleChoice(
  restaurantId: string,
  input: { role?: unknown; customRoleId?: unknown },
): Promise<RoleChoice | Response> {
  if (input.customRoleId !== undefined && input.customRoleId !== null && input.customRoleId !== "") {
    if (typeof input.customRoleId !== "string") {
      return Response.json({ error: "Diese Rolle gibt es nicht.", code: "INVALID_ROLE" }, { status: 400 });
    }
    const custom = await loadCustomRole(restaurantId, input.customRoleId);
    if (!custom) return Response.json({ error: "Rolle nicht gefunden", code: "INVALID_ROLE" }, { status: 400 });
    return {
      kind: "custom",
      customRoleId: custom.id,
      name: custom.name,
      permissions: custom.permissions,
    };
  }
  if (!isMembershipRole(input.role)) {
    return Response.json(
      {
        error: "Diese Rolle kann in einem Restaurant nicht vergeben werden.",
        code: "INVALID_ROLE",
        allowed: MEMBERSHIP_ROLES,
      },
      { status: 400 },
    );
  }
  return { kind: "builtin", role: input.role };
}

/**
 * Validates a permission list for a custom role: known keys of restaurant
 * scope only (R7). Returns the clean list or a 400 response.
 */
export function parseCustomRolePermissions(input: unknown): RestaurantPermission[] | Response {
  if (!Array.isArray(input)) {
    return Response.json(
      { error: "Die Berechtigungen müssen als Liste angegeben werden.", code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }
  const unknown = input.filter((p) => !isPermission(p));
  if (unknown.length > 0) {
    return Response.json(
      { error: "Unbekannte Berechtigung", code: "UNKNOWN_PERMISSION", unknown },
      { status: 400 },
    );
  }
  const outside = (input as Permission[]).filter((p) => !isRestaurantPermission(p));
  if (outside.length > 0) {
    return Response.json(
      {
        error: "Eigene Rollen können nur Berechtigungen innerhalb des Restaurants enthalten.",
        code: "PERMISSION_OUT_OF_SCOPE",
        outside,
      },
      { status: 400 },
    );
  }
  return [...new Set(input as RestaurantPermission[])].sort();
}

/** 403 when `held` does not cover `wanted`, otherwise null. */
export function grantCheck(
  held: ReadonlySet<Permission>,
  wanted: Iterable<Permission>,
): Response | null {
  const missing = missingFrom(wanted, held);
  return missing.length > 0 ? cannotGrant(missing) : null;
}

// ── Custom roles ──────────────────────────────────────────────────

export type CustomRoleRow = {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  permissions: RestaurantPermission[];
  createdAt: Date;
  updatedAt: Date;
};

function cleanCustomPermissions(raw: unknown): RestaurantPermission[] {
  return Array.isArray(raw) ? (raw.filter(isRestaurantPermission) as RestaurantPermission[]) : [];
}

export async function loadCustomRole(
  restaurantId: string,
  id: string,
  conn: Conn = db,
): Promise<CustomRoleRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await conn
    .select()
    .from(customRoles)
    .where(and(eq(customRoles.id, id), eq(customRoles.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return null;
  return { ...row, permissions: cleanCustomPermissions(row.permissions) };
}

export async function listCustomRoles(
  restaurantId: string,
): Promise<Array<CustomRoleRow & { memberCount: number }>> {
  const rows = await db
    .select({
      role: customRoles,
      memberCount: sql<number>`(
        select count(*)::int from ${userRestaurants}
        where ${userRestaurants.customRoleId} = ${customRoles.id}
      )`,
    })
    .from(customRoles)
    .where(eq(customRoles.restaurantId, restaurantId))
    .orderBy(customRoles.name);
  return rows.map((r) => ({
    ...r.role,
    permissions: cleanCustomPermissions(r.role.permissions),
    memberCount: r.memberCount,
  }));
}

// ── Members ───────────────────────────────────────────────────────

export type MemberRow = {
  userId: string;
  role: string;
  customRoleId: string | null;
  customRoleName: string | null;
  customRolePermissions: unknown;
};

export async function loadMember(
  restaurantId: string,
  userId: string,
  conn: Conn = db,
): Promise<MemberRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const [row] = await conn
    .select({
      userId: userRestaurants.userId,
      role: userRestaurants.role,
      customRoleId: customRoles.id,
      customRoleName: customRoles.name,
      customRolePermissions: customRoles.permissions,
    })
    .from(userRestaurants)
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(and(eq(userRestaurants.restaurantId, restaurantId), eq(userRestaurants.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** May a caller with `held` change or remove this member? */
export function canManageMember(held: ReadonlySet<Permission>, member: MemberRow): boolean {
  return missingFrom(membershipPermissions(member), held).length === 0;
}

/**
 * May the caller manage a staff-app device of `ownerUserId` (lock, unlock,
 * rename, limit, sign out, remove)? The rule of the team routes: nobody
 * manages the access of a person who holds more than they do. A device is
 * that person's access, so a manager must not lock or cut down the owner's
 * tablet (finding VA-04). Everybody may manage their own devices, and a
 * device whose person has left the team can be cleaned up by anyone who may
 * manage devices.
 *
 * Returns the 403 to send, or null.
 */
export async function deviceManagementRefusal(
  caller: { userId: string; permissions: ReadonlySet<Permission> },
  restaurantId: string,
  ownerUserId: string,
): Promise<Response | null> {
  if (ownerUserId === caller.userId) return null;
  const member = await loadMember(restaurantId, ownerUserId);
  if (!member) return null;
  return canManageMember(caller.permissions, member) ? null : cannotManageMember();
}

function isOwnerMembership(m: { role: string; customRoleId: string | null }): boolean {
  return m.role === OWNER_ROLE && !m.customRoleId;
}

/**
 * True when `userId` is an owner of the restaurant and nobody else is. Takes
 * row locks on the owner memberships, so call it inside the transaction that
 * makes the change: two owners cannot demote each other at the same time.
 */
export async function isLastOwner(tx: Tx, restaurantId: string, userId: string): Promise<boolean> {
  const owners = await tx
    .select({ userId: userRestaurants.userId })
    .from(userRestaurants)
    .where(
      and(
        eq(userRestaurants.restaurantId, restaurantId),
        eq(userRestaurants.role, OWNER_ROLE),
        isNull(userRestaurants.customRoleId),
      ),
    )
    .for("update");
  return owners.some((o) => o.userId === userId) && owners.length === 1;
}

/**
 * Restaurants in which `userId` is the only owner. Deleting that account
 * would leave them without one.
 */
export async function restaurantsWhereLastOwner(userId: string, conn: Conn = db): Promise<string[]> {
  const mine = await conn
    .select({ restaurantId: userRestaurants.restaurantId })
    .from(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, userId),
        eq(userRestaurants.role, OWNER_ROLE),
        isNull(userRestaurants.customRoleId),
      ),
    );
  if (mine.length === 0) return [];
  const ids = mine.map((m) => m.restaurantId);
  const others = await conn
    .selectDistinct({ restaurantId: userRestaurants.restaurantId })
    .from(userRestaurants)
    .where(
      and(
        inArray(userRestaurants.restaurantId, ids),
        ne(userRestaurants.userId, userId),
        eq(userRestaurants.role, OWNER_ROLE),
        isNull(userRestaurants.customRoleId),
      ),
    );
  const covered = new Set(others.map((o) => o.restaurantId));
  return ids.filter((id) => !covered.has(id));
}

/**
 * End everything that lets `userId` act in `restaurantId` from a device or a
 * delegated token: staff-app devices with their sessions, unused QR logins,
 * the calendar address, OAuth grants for that restaurant (decision R8, finding 3).
 */
export async function revokeRestaurantCredentials(
  conn: Conn,
  restaurantId: string,
  userId: string,
): Promise<{ devices: number }> {
  const now = new Date();
  // Their devices in this restaurant stop being notified (before the device
  // rows go, which is how the tokens are found).
  await removePushTokensOfMember(restaurantId, userId, conn);
  const devices = await conn
    .select({ id: staffDevices.id })
    .from(staffDevices)
    .where(and(eq(staffDevices.restaurantId, restaurantId), eq(staffDevices.userId, userId)));
  if (devices.length > 0) {
    const ids = devices.map((d) => d.id);
    await conn
      .update(oauthTokens)
      .set({ revokedAt: now })
      .where(and(inArray(oauthTokens.deviceId, ids), isNull(oauthTokens.revokedAt)));
    // The device rows go too; their tokens and QR logins cascade. What the
    // tablets are told when they next ask is noted first (MA-19).
    await noteDeviceSessionsOfLeaver(conn, ids);
    await conn.delete(staffDevices).where(inArray(staffDevices.id, ids));
  }
  await conn
    .delete(staffLoginTokens)
    .where(
      and(eq(staffLoginTokens.restaurantId, restaurantId), eq(staffLoginTokens.userId, userId)),
    );
  // The address of the calendar must not come back to life with the person.
  await conn
    .delete(calendarFeeds)
    .where(and(eq(calendarFeeds.restaurantId, restaurantId), eq(calendarFeeds.userId, userId)));
  await conn
    .update(oauthTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(oauthTokens.userId, userId),
        eq(oauthTokens.restaurantId, restaurantId),
        ne(oauthTokens.clientId, STAFF_APP_CLIENT_ID),
        isNull(oauthTokens.revokedAt),
      ),
    );
  return { devices: devices.length };
}

/**
 * End every session of an account after its password changed: the browser
 * sessions (through `session_version`, bumped by the caller), staff-app
 * sessions and OAuth grants. API keys are restaurant credentials and stay.
 */
export async function revokeAccountTokens(conn: Conn, userId: string): Promise<void> {
  await conn
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthTokens.userId, userId), isNull(oauthTokens.revokedAt)));
}

export type RemoveResult = "removed" | "not_found" | "last_owner";

/**
 * Remove a membership with the last-owner check and credential clean-up.
 * The audit entry is written by the calling route (admin: team.member.*,
 * platform: platform.membership.*), not here; the same goes for
 * changeMemberRole().
 */
export async function removeMember(restaurantId: string, userId: string): Promise<RemoveResult> {
  return db.transaction(async (tx) => {
    const member = await loadMember(restaurantId, userId, tx);
    if (!member) return "not_found";
    if (isOwnerMembership(member) && (await isLastOwner(tx, restaurantId, userId))) {
      return "last_owner";
    }
    await tx
      .delete(userRestaurants)
      .where(
        and(eq(userRestaurants.restaurantId, restaurantId), eq(userRestaurants.userId, userId)),
      );
    await revokeRestaurantCredentials(tx, restaurantId, userId);
    return "removed";
  });
}

export type RoleChangeResult = "changed" | "not_found" | "last_owner";

/** Change a member's role with the last-owner check. */
export async function changeMemberRole(
  restaurantId: string,
  userId: string,
  choice: RoleChoice,
): Promise<RoleChangeResult> {
  return db.transaction(async (tx) => {
    const member = await loadMember(restaurantId, userId, tx);
    if (!member) return "not_found";
    const staysOwner = choice.kind === "builtin" && choice.role === OWNER_ROLE;
    if (isOwnerMembership(member) && !staysOwner && (await isLastOwner(tx, restaurantId, userId))) {
      return "last_owner";
    }
    await tx
      .update(userRestaurants)
      .set(membershipColumns(choice))
      .where(
        and(eq(userRestaurants.restaurantId, restaurantId), eq(userRestaurants.userId, userId)),
      );
    return "changed";
  });
}

/** Built-in membership roles with what a caller holding `held` may assign. */
export function describeAssignableRoles(held: ReadonlySet<Permission>) {
  return MEMBERSHIP_ROLES.map((key) => {
    const permissions = [...restaurantPermissionsOfRole(key)].sort();
    return {
      key,
      label: BUILT_IN_ROLES[key].label,
      description: BUILT_IN_ROLES[key].description,
      permissions,
      assignable: missingFrom(permissions, held).length === 0,
    };
  });
}
