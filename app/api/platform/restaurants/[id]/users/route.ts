import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { customRoles, passwordResetTokens, userRestaurants, users } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import { restaurantInScope } from "@/lib/account";
import { accountLevelOf } from "@/lib/platform/account-roles";

/**
 * GET /api/platform/restaurants/[id]/users - staff attached to a restaurant.
 * `role` is the role in this restaurant (a built-in role or "custom"),
 * `roleLabel` its German name; `accountLevel` is the account's role above
 * the restaurants and has nothing to do with it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize(["platform.users.read", "org.users.read"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  if (!(await restaurantInScope(ctx, id))) {
    return notFound("Restaurant nicht gefunden");
  }

  const rows = await db
    .select({
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: userRestaurants.role,
      customRoleId: customRoles.id,
      customRoleName: customRoles.name,
      accountRole: users.role,
      lastLoginAt: users.lastLoginAt,
      invitePending: sql<boolean>`exists(
        select 1 from ${passwordResetTokens}
        where ${passwordResetTokens.userId} = ${users.id}
          and ${passwordResetTokens.purpose} = 'invite'
          and ${passwordResetTokens.usedAt} is null
      )`,
    })
    .from(userRestaurants)
    .innerJoin(users, eq(userRestaurants.userId, users.id))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(eq(userRestaurants.restaurantId, id))
    .orderBy(users.lastName, users.firstName);

  return Response.json(
    rows.map((r) => ({
      ...r,
      // The owner check of other screens reads the built-in role; a custom
      // role is never an owner.
      role: r.customRoleId ? "custom" : r.role,
      roleLabel: r.customRoleId ? (r.customRoleName ?? "") : roleLabel(r.role),
      accountLevel: accountLevelOf(r.accountRole),
    })),
  );
}
