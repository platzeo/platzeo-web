import { db } from "@/lib/db";
import {
  users,
  organisations,
  userRestaurants,
  passwordResetTokens,
} from "@/lib/db/schema";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { PLATFORM_LEVEL_ROLES, canManageUser } from "@/lib/account";

/**
 * GET /api/platform/users
 * Platform admins see everyone; org owners see their organisation's
 * members. Each row carries `manageable` so the UI can hide actions the
 * API would reject anyway.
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
    .where(
      scope.orgId !== null
        ? and(eq(users.orgId, scope.orgId), notInArray(users.role, PLATFORM_LEVEL_ROLES))
        : undefined,
    )
    .orderBy(users.createdAt);

  const mayManage = scope.can("platform.users.manage") || scope.can("org.users.manage");
  const result = rows.map((row) => ({
    ...row,
    manageable: mayManage && canManageUser(scope, row),
  }));

  return Response.json(result);
}
