import { db } from "@/lib/db";
import { customRoles } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/account";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
import { recordEvent, change } from "@/lib/events";
import { paymentsConfigured } from "@/lib/payments/config";
import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  RESTAURANT_PERMISSIONS,
  isRestaurantPermission,
  missingFrom,
  type RestaurantPermission,
} from "@/lib/permissions/catalogue";
import {
  customRoleDescriptionSchema,
  customRoleNameSchema,
  describeAssignableRoles,
  grantCheck,
  listCustomRoles,
  parseCustomRolePermissions,
  roleNameTaken,
} from "@/lib/permissions/team";

/**
 * GET /api/admin/roles
 * Everything the roles screen needs: the restaurant-scope part of the
 * permission catalogue, the built-in roles and the restaurant's custom roles.
 */
export async function GET() {
  const ctx = await authorize(["staff.read", "roles.manage"]);
  if (ctx instanceof Response) return ctx;

  const mayManage = ctx.can("roles.manage");
  const custom = await listCustomRoles(ctx.restaurantId);
  // Nothing about guests' payments while they are not set up on this server.
  const offered = (key: RestaurantPermission) => PERMISSIONS[key].group !== "payments" || paymentsConfigured();

  return Response.json({
    groups: Object.entries(PERMISSION_GROUPS).map(([key, label]) => ({ key, label })),
    catalogue: RESTAURANT_PERMISSIONS.filter(offered).map((key) => ({
      key,
      label: PERMISSIONS[key].label,
      group: PERMISSIONS[key].group,
      access: PERMISSIONS[key].access,
      device: PERMISSIONS[key].device,
      apiKey: PERMISSIONS[key].apiKey,
      // The caller can put it into a role only if they hold it themselves.
      grantable: ctx.can(key),
    })),
    builtIn: describeAssignableRoles(ctx.permissions).map((role) => ({
      ...role,
      permissions: role.permissions.filter((key) => !isRestaurantPermission(key) || offered(key)),
    })),
    custom: custom.map((c) => {
      const within = missingFrom(c.permissions, ctx.permissions).length === 0;
      return {
        id: c.id,
        name: c.name,
        description: c.description,
        permissions: c.permissions,
        memberCount: c.memberCount,
        assignable: within,
        editable: mayManage && within,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      };
    }),
  });
}

/** Why a role name is refused, in German: zod's own sentence for a missing name is English (W-119). */
function roleNameMessage(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") return "Bitte geben Sie einen Namen ein.";
  return "Der Name darf höchstens 100 Zeichen lang sein.";
}

/**
 * POST /api/admin/roles   { name, description?, permissions: string[] }
 * Create a custom role for the active restaurant.
 */
export async function POST(request: Request) {
  const ctx = await authorize("roles.manage");
  if (ctx instanceof Response) return ctx;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return apiError("INVALID_JSON");
  }
  const name = customRoleNameSchema.safeParse(body.name);
  if (!name.success) {
    return validationError({ name: roleNameMessage(body.name) });
  }
  const description = customRoleDescriptionSchema.safeParse(body.description ?? "");
  if (!description.success) {
    return validationError({ description: "Die Beschreibung ist zu lang." });
  }
  const permissions = parseCustomRolePermissions(body.permissions);
  if (permissions instanceof Response) return permissions;

  const denied = grantCheck(ctx.permissions, permissions);
  if (denied) return denied;

  try {
    const [created] = await db
      .insert(customRoles)
      .values({
        restaurantId: ctx.restaurantId,
        name: name.data,
        description: description.data,
        permissions,
        createdBy: ctx.user.id,
      })
      .returning();
    await recordEvent(ctx, {
      action: "role.created",
      entity: { type: "role", id: created.id, label: created.name },
      changes: change("permissions", null, permissions.length === 1 ? "1 Recht" : `${permissions.length} Rechte`),
    });
    return Response.json(
      {
        id: created.id,
        name: created.name,
        description: created.description,
        permissions,
        memberCount: 0,
      },
      { status: 201 },
    );
  } catch (err) {
    if (isUniqueViolation(err)) return roleNameTaken();
    throw err;
  }
}
