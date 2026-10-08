import { db } from "@/lib/db";
import { customRoles } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/account";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { validationError } from "@/lib/api-errors";
import { accessToRestaurant, isUuid } from "@/lib/permissions/access";
import { grantCheck, loadCustomRole, roleNameTaken } from "@/lib/permissions/team";
import { recordEvent, change } from "@/lib/events";

/**
 * POST /api/admin/roles/[id]/copy   { restaurantId, name? }
 * Copy a custom role of the active restaurant into another restaurant
 * (decision R7). The caller must be allowed to manage roles in both, and
 * must hold every permission of the role in the target as well.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("roles.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const role = await loadCustomRole(ctx.restaurantId, id);
  if (!role) return notFound("Rolle nicht gefunden");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const targetId = body?.restaurantId;
  if (!isUuid(targetId)) {
    return validationError({ restaurantId: "Bitte wählen Sie das Zielrestaurant." });
  }
  if (targetId === ctx.restaurantId) {
    return validationError({ restaurantId: "Bitte wählen Sie ein anderes Restaurant als Ziel." });
  }

  // What the caller holds in the target restaurant, resolved the same way as
  // for a request made there. No access and "does not exist" look the same.
  const target = await accessToRestaurant(ctx.user, targetId);
  if (!target) return notFound("Restaurant nicht gefunden");
  if (!target.permissions.has("roles.manage")) {
    return Response.json(
      {
        error: "Im Zielrestaurant dürfen Sie keine Rollen verwalten.",
        code: "FORBIDDEN",
        permission: "roles.manage",
      },
      { status: 403 },
    );
  }
  const denied = grantCheck(target.permissions, role.permissions);
  if (denied) return denied;

  const name =
    typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 100) : role.name;

  try {
    const [created] = await db
      .insert(customRoles)
      .values({
        restaurantId: target.restaurant.id,
        name,
        description: role.description,
        permissions: role.permissions,
        createdBy: ctx.user.id,
      })
      .returning();
    // The new role lives in the target restaurant, so the entry is filed there.
    await recordEvent(ctx, {
      action: "role.copied",
      restaurantId: target.restaurant.id,
      organisationId: target.restaurant.orgId,
      entity: { type: "role", id: created.id, label: created.name },
      summary: `Rolle kopiert: ${created.name} (aus ${ctx.restaurant.name})`,
      changes: change(
        "permissions",
        null,
        role.permissions.length === 1 ? "1 Recht" : `${role.permissions.length} Rechte`,
      ),
    });
    return Response.json(
      {
        id: created.id,
        restaurantId: created.restaurantId,
        name: created.name,
        description: created.description,
        permissions: role.permissions,
      },
      { status: 201 },
    );
  } catch (err) {
    if (isUniqueViolation(err)) return roleNameTaken();
    throw err;
  }
}
