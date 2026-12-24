import { db } from "@/lib/db";
import {
  customRoles,
  users,
  organisations,
  restaurants,
  userRestaurants,
  passwordResetTokens,
  userTwoFactor,
} from "@/lib/db/schema";
import { and, asc, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import { PLATFORM_LEVEL_ROLES, canManageUser } from "@/lib/account";
import { accountLevelLabel, accountLevelOf } from "@/lib/platform/account-roles";

/**
 * GET /api/platform/users
 * Platform admins see everyone; org owners see their organisation's
 * members. Each row carries `manageable` so the UI can hide actions the
 * API would reject anyway.
 *
 * Two kinds of role, kept apart: `accountLevel` is the role above the
 * restaurants (platform admin, platform support, organisation owner or
 * "none"), `memberships` holds the role in each restaurant. `role` is the
 * stored account role and says nothing about a restaurant.
 */
export async function GET() {
  const scope = await authorize(["platform.users.read", "org.users.read"]);
  if (scope instanceof Response) return scope;

  const rows = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      orgId: users.orgId,
      orgName: organisations.name,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
      restaurantCount: sql<number>`(select count(*)::int from ${userRestaurants} where ${userRestaurants.userId} = ${users.id})`,
      twoFactor: isNotNull(userTwoFactor.enabledAt).mapWith(Boolean),
      invitePending: sql<boolean>`exists(
        select 1 from ${passwordResetTokens}
        where ${passwordResetTokens.userId} = ${users.id}
          and ${passwordResetTokens.purpose} = 'invite'
          and ${passwordResetTokens.usedAt} is null
          and ${passwordResetTokens.expiresAt} > now()
      )`,
    })
    .from(users)
    .leftJoin(organisations, eq(users.orgId, organisations.id))
    .leftJoin(userTwoFactor, eq(userTwoFactor.userId, users.id))
    .where(
      scope.orgId !== null
        ? and(eq(users.orgId, scope.orgId), notInArray(users.role, PLATFORM_LEVEL_ROLES))
        : undefined,
    )
    .orderBy(users.createdAt);

  // The role per restaurant. An organisation owner sees the memberships in
  // the own organisation's restaurants only.
  const ids = rows.map((r) => r.id);
  const membershipRows = ids.length
    ? await db
        .select({
          userId: userRestaurants.userId,
          restaurantId: restaurants.id,
          restaurantName: restaurants.name,
          role: userRestaurants.role,
          customRoleId: customRoles.id,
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
        .where(
          and(
            inArray(userRestaurants.userId, ids),
            scope.orgId !== null ? eq(restaurants.orgId, scope.orgId) : undefined,
          ),
        )
        .orderBy(asc(restaurants.name), asc(restaurants.id))
    : [];
  type Membership = {
    restaurantId: string;
    restaurantName: string;
    role: string;
    roleLabel: string;
    customRoleId: string | null;
  };
  const membershipsOf = new Map<string, Membership[]>();
  for (const m of membershipRows) {
    const list = membershipsOf.get(m.userId) ?? [];
    list.push({
      restaurantId: m.restaurantId,
      restaurantName: m.restaurantName,
      role: m.customRoleId ? "custom" : m.role,
      roleLabel: m.customRoleId ? (m.customRoleName ?? "") : roleLabel(m.role),
      customRoleId: m.customRoleId,
    });
    membershipsOf.set(m.userId, list);
  }

  const mayManage = scope.can("platform.users.manage") || scope.can("org.users.manage");
  const result = rows.map((row) => {
    const accountLevel = accountLevelOf(row.role);
    return {
      ...row,
      accountLevel,
      accountLevelLabel: accountLevelLabel(accountLevel),
      memberships: membershipsOf.get(row.id) ?? [],
      manageable: mayManage && canManageUser(scope, row),
    };
  });

  return Response.json(result);
}
