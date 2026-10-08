import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { apiError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { customRoles, organisations, userRestaurants, restaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import { DEFAULT_MEMBER_ROLE, membershipColumns, resolveRoleChoice } from "@/lib/permissions/team";
import { change, recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { membershipCreateApiSchema } from "@/lib/validations";
import { loadManagedUser, restaurantInScope } from "@/lib/account";

/**
 * GET /api/platform/users/[id]/restaurants - memberships of a user, each
 * with the role the person has in that restaurant (a built-in role, or
 * "custom" with the custom role's id and name).
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.read", "org.users.read"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id, "read");
  if (targetErr) return targetErr;

  const rows = await db
    .select({
      restaurantId: userRestaurants.restaurantId,
      role: userRestaurants.role,
      customRoleId: customRoles.id,
      customRoleName: customRoles.name,
      restaurantName: restaurants.name,
      restaurantSlug: restaurants.slug,
      restaurantCity: restaurants.city,
      restaurantStatus: restaurants.status,
      orgId: restaurants.orgId,
      orgName: organisations.name,
    })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(userRestaurants.restaurantId, restaurants.id))
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(
      and(
        eq(userRestaurants.userId, target.id),
        // Org owners only see memberships in their own restaurants.
        scope.orgId !== null ? eq(restaurants.orgId, scope.orgId) : undefined,
      ),
    )
    .orderBy(restaurants.name);

  return Response.json(
    rows.map((r) => ({
      ...r,
      role: r.customRoleId ? "custom" : r.role,
      roleLabel: r.customRoleId ? (r.customRoleName ?? "") : roleLabel(r.role),
    })),
  );
}

/**
 * POST /api/platform/users/[id]/restaurants - attach a user to a restaurant.
 * Body `{ restaurantId, role }` or `{ restaurantId, customRoleId }`. The role
 * is the one the caller names; without one it is the weakest everyday role
 * ("Empfang"). The account role is never taken over: it says nothing about
 * what the person should do in this restaurant.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.memberships.manage", "org.memberships.manage"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = membershipCreateApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const restaurant = await restaurantInScope(scope, parsed.data.restaurantId);
  if (!restaurant) {
    return Response.json({ error: "Restaurant nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }

  // An account of another organisation is not put into a team over the
  // person's head: the invitation (POST /api/platform/users/invite) asks them.
  if (target.orgId && restaurant.orgId && target.orgId !== restaurant.orgId) {
    return apiError("OTHER_ORGANISATION");
  }

  // A membership never carries a role above the restaurant, whoever asks;
  // a custom role must be one of this restaurant.
  const choice = await resolveRoleChoice(restaurant.id, {
    role: parsed.data.role ?? (parsed.data.customRoleId ? undefined : DEFAULT_MEMBER_ROLE),
    customRoleId: parsed.data.customRoleId,
  });
  if (choice instanceof Response) return choice;
  const roleName = choice.kind === "custom" ? choice.name : roleLabel(choice.role);

  const [assignment] = await db
    .insert(userRestaurants)
    .values({ userId: target.id, restaurantId: restaurant.id, ...membershipColumns(choice) })
    .onConflictDoNothing()
    .returning();

  if (!assignment) {
    return Response.json(
      { error: "Der Nutzer ist diesem Restaurant bereits zugewiesen", code: "ALREADY_MEMBER" },
      { status: 409 }
    );
  }

  await recordEvent(scope, {
    action: "platform.membership.added",
    restaurantId: restaurant.id,
    organisationId: restaurant.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
    changes: change("role", null, roleName),
    reauthorize: { userId: target.id },
  });

  return Response.json(
    {
      ...assignment,
      role: choice.kind === "custom" ? "custom" : choice.role,
      roleLabel: roleName,
      restaurantName: restaurant.name,
    },
    { status: 201 }
  );
}
