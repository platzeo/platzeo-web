import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { userRestaurants, restaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import { change, recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { membershipCreateApiSchema } from "@/lib/validations";
import {
  assignableMembershipRoles,
  defaultMembershipRole,
  loadManagedUser,
  restaurantInScope,
} from "@/lib/account";

/** GET /api/platform/users/[id]/restaurants - memberships of a user. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await authorize(["platform.users.read", "org.users.read"]);
  if (scope instanceof Response) return scope;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id, "read");
  if (targetErr) return targetErr;

  const result = await db
    .select({
      restaurantId: userRestaurants.restaurantId,
      role: userRestaurants.role,
      restaurantName: restaurants.name,
      restaurantSlug: restaurants.slug,
      restaurantCity: restaurants.city,
    })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(userRestaurants.restaurantId, restaurants.id))
    .where(
      and(
        eq(userRestaurants.userId, target.id),
        // Org owners only see memberships in their own restaurants.
        scope.orgId !== null ? eq(restaurants.orgId, scope.orgId) : undefined,
      ),
    )
    .orderBy(restaurants.name);

  return Response.json(result);
}

/** POST /api/platform/users/[id]/restaurants - attach a user to a restaurant. */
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

  // A membership never carries a role above the restaurant, whoever asks.
  const role = parsed.data.role ?? defaultMembershipRole(target.role);
  if (!assignableMembershipRoles().includes(role)) {
    return Response.json(
      {
        error: "Diese Rolle kann in einem Restaurant nicht vergeben werden.",
        code: "INVALID_ROLE",
        allowed: assignableMembershipRoles(),
      },
      { status: 400 }
    );
  }

  const [assignment] = await db
    .insert(userRestaurants)
    .values({
      userId: target.id,
      restaurantId: restaurant.id,
      role: role as (typeof userRestaurants.$inferInsert)["role"],
    })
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
    changes: change("role", null, roleLabel(role)),
    reauthorize: { userId: target.id },
  });

  return Response.json(
    { ...assignment, restaurantName: restaurant.name },
    { status: 201 }
  );
}
