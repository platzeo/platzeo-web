import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { userRestaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requirePlatformScope } from "@/lib/api-auth";
import { membershipRoleApiSchema, zodFieldErrors } from "@/lib/validations";
import { assignableRoles, loadManagedUser, restaurantInScope } from "@/lib/account";

type Ctx = { params: Promise<{ id: string; restaurantId: string }> };

/** PATCH - change the role a user has inside one restaurant. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id, restaurantId } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const parsed = membershipRoleApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: errors.role ?? "Ungültige Rolle", errors },
      { status: 400 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (!(await restaurantInScope(scope, restaurantId))) {
    return Response.json({ error: "Restaurant nicht gefunden" }, { status: 404 });
  }
  if (!assignableRoles(scope).includes(parsed.data.role)) {
    return Response.json(
      { error: "Diese Rolle dürfen Sie nicht vergeben" },
      { status: 403 }
    );
  }

  const [updated] = await db
    .update(userRestaurants)
    .set({ role: parsed.data.role })
    .where(
      and(
        eq(userRestaurants.userId, target.id),
        eq(userRestaurants.restaurantId, restaurantId)
      )
    )
    .returning();

  if (!updated) {
    return Response.json({ error: "Zuweisung nicht gefunden" }, { status: 404 });
  }

  return Response.json(updated);
}

/** DELETE - detach a user from a restaurant. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id, restaurantId } = await params;

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (!(await restaurantInScope(scope, restaurantId))) {
    return Response.json({ error: "Restaurant nicht gefunden" }, { status: 404 });
  }

  const [deleted] = await db
    .delete(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, target.id),
        eq(userRestaurants.restaurantId, restaurantId)
      )
    )
    .returning();

  if (!deleted) {
    return Response.json({ error: "Zuweisung nicht gefunden" }, { status: 404 });
  }

  return Response.json({ success: true });
}
