import { auth } from "@/lib/auth";
import { cookies, headers } from "next/headers";
import { db } from "@/lib/db";
import {
  oauthTokens,
  users,
  userRestaurants,
  staffDevices,
} from "@/lib/db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";
import { hashToken } from "@/lib/security";

export type SessionUser = {
  id: string;
  email: string;
  role: string;
  firstName: string;
  lastName: string;
  restaurantId: string | null;
};

async function staffBearerUser(): Promise<SessionUser | null> {
  const h = await headers();
  const authHeader = h.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token || !token.startsWith("plz_staff_")) return null;

  const [session] = await db
    .select()
    .from(oauthTokens)
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        eq(oauthTokens.clientId, "staff-app"),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!session) return null;

  let restaurantId: string | null = null;
  let role: string | null = null;

  if (session.deviceId) {
    const [deviceRow] = await db
      .select({
        restaurantId: staffDevices.restaurantId,
        lockedAt: staffDevices.lockedAt,
      })
      .from(staffDevices)
      .where(eq(staffDevices.id, session.deviceId))
      .limit(1);
    if (!deviceRow || deviceRow.lockedAt) return null;
    restaurantId = deviceRow.restaurantId;
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);
  if (!user) return null;

  if (!restaurantId) {
    const [membership] = await db
      .select({ restaurantId: userRestaurants.restaurantId })
      .from(userRestaurants)
      .where(eq(userRestaurants.userId, user.id))
      .limit(1);
    if (membership) restaurantId = membership.restaurantId;
  }

  if (restaurantId) {
    const [m] = await db
      .select({ role: userRestaurants.role })
      .from(userRestaurants)
      .where(
        and(
          eq(userRestaurants.userId, user.id),
          eq(userRestaurants.restaurantId, restaurantId),
        ),
      )
      .limit(1);
    if (m?.role) role = m.role;
  }

  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: role ?? user.role,
    restaurantId,
  };
}

/**
 * Get the authenticated user or return a 401 Response.
 * Returns [user, null] on success, [null, Response] on failure.
 * Accepts NextAuth cookies OR a staff-app Bearer token.
 */
export async function requireAuth(): Promise<
  [SessionUser, null] | [null, Response]
> {
  const session = await auth();
  if (session?.user) {
    return [session.user as SessionUser, null];
  }

  const staffUser = await staffBearerUser();
  if (staffUser) return [staffUser, null];

  return [null, Response.json({ error: "Unauthorized" }, { status: 401 })];
}

/**
 * Get the authenticated user and their restaurant ID, or return an error Response.
 * Returns [user, restaurantId, null] on success, [null, null, Response] on failure.
 */
export async function requireRestaurantAuth(): Promise<
  [SessionUser, string, null] | [null, null, Response]
> {
  const [user, errorRes] = await requireAuth();
  if (!user) return [null, null, errorRes!];

  let restaurantId = user.restaurantId;

  // Platform admins can impersonate a restaurant via cookie set by /api/platform/impersonate
  if (!restaurantId && user.role === "platform_admin") {
    const cookieStore = await cookies();
    const override = cookieStore.get("platform_restaurant_override");
    restaurantId = override?.value ?? null;
  }

  if (!restaurantId) {
    return [
      null,
      null,
      Response.json({ error: "No restaurant assigned" }, { status: 403 }),
    ];
  }
  return [user, restaurantId, null];
}

/**
 * Require platform_admin only. Used by the platform-wide admin endpoints
 * that read or write resources across organisations.
 *
 * Historically this also accepted `org_owner`, but those endpoints never
 * scoped queries to the caller's org, which let any org owner modify
 * arbitrary restaurants/users. Org-scoped admin flows must go through
 * dedicated endpoints that enforce `orgId` equality.
 */
export async function requireSuperAdmin(): Promise<
  [SessionUser, null] | [null, Response]
> {
  const [user, errorRes] = await requireAuth();
  if (!user) return [null, errorRes!];

  if (user.role !== "platform_admin") {
    return [null, Response.json({ error: "Forbidden" }, { status: 403 })];
  }
  return [user, null];
}

/** @deprecated Use {@link requireSuperAdmin}. Kept as an alias so any stragglers still gate correctly. */
export const requirePlatformAuth = requireSuperAdmin;

/** Roles that operate above a single restaurant. */
export const PLATFORM_ROLES = ["platform_admin", "org_owner"] as const;
/** Roles that are bound to one or more restaurants. */
export const RESTAURANT_ROLES = ["restaurant_owner", "manager", "host"] as const;
/** Every value of the `user_role` enum. Keep in sync with lib/db/schema.ts. */
export const USER_ROLES = [...PLATFORM_ROLES, ...RESTAURANT_ROLES] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * The reach of a caller inside the /platform area.
 * `orgId === null` means unrestricted (platform admin); otherwise every
 * query must be limited to that organisation (org owner).
 */
export type PlatformScope = {
  user: SessionUser;
  orgId: string | null;
};

/**
 * Platform admins get an unrestricted scope; org owners get a scope
 * limited to their organisation (403 if they have none). Everyone else
 * is rejected. Endpoints using this MUST filter by `scope.orgId`.
 */
export async function requirePlatformScope(): Promise<
  [PlatformScope, null] | [null, Response]
> {
  const [user, errorRes] = await requireAuth();
  if (!user) return [null, errorRes!];

  if (user.role === "platform_admin") {
    return [{ user, orgId: null }, null];
  }

  if (user.role === "org_owner") {
    const [row] = await db
      .select({ orgId: users.orgId })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    if (!row?.orgId) {
      return [
        null,
        Response.json(
          { error: "Ihr Konto ist keiner Organisation zugeordnet" },
          { status: 403 },
        ),
      ];
    }
    return [{ user, orgId: row.orgId }, null];
  }

  return [null, Response.json({ error: "Forbidden" }, { status: 403 })];
}

// Roles allowed to perform daily floor operations from the staff app
// (reservations, table state, loyalty stamps).
export const STAFF_OPS_ROLES = new Set<string>([
  "platform_admin",
  "org_owner",
  "restaurant_owner",
  "manager",
  "host",
]);

// Roles allowed to perform restaurant configuration changes
// (table layout, deletes, settings, team & devices). Excludes `host`.
export const STAFF_ADMIN_ROLES = new Set<string>([
  "platform_admin",
  "org_owner",
  "restaurant_owner",
  "manager",
]);

/**
 * Returns a 403 Response if the user's role is not in the allowed set,
 * or null if the user is permitted. Use after `requireRestaurantAuth`
 * to gate mutating endpoints reachable by lower-privilege staff bearers.
 */
export function requireRole(
  user: SessionUser,
  allowed: Set<string>,
): Response | null {
  if (allowed.has(user.role)) return null;
  return Response.json({ error: "Forbidden" }, { status: 403 });
}
