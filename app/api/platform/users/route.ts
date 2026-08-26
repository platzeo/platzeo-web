import { db } from "@/lib/db";
import {
  users,
  organisations,
  userRestaurants,
  passwordResetTokens,
} from "@/lib/db/schema";
import { and, eq, ne, sql } from "drizzle-orm";
import { requirePlatformScope } from "@/lib/api-auth";
import { canManageUser } from "@/lib/account";

/**
 * GET /api/platform/users
 * Platform admins see everyone; org owners see their organisation's
 * members. Each row carries `manageable` so the UI can hide actions the
 * API would reject anyway.
 */
export async function GET() {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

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
      scope.orgId
        ? and(eq(users.orgId, scope.orgId), ne(users.role, "platform_admin"))
        : undefined,
    )
    .orderBy(users.createdAt);

  const result = rows.map((row) => ({
    ...row,
    manageable: canManageUser(scope, row),
  }));

  return Response.json(result);
}
