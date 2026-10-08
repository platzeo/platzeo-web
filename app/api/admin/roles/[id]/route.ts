import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { customRoles, userRestaurants } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/account";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
import { recordEvent, change, diff } from "@/lib/events";
import {
  customRoleDescriptionSchema,
  customRoleNameSchema,
  grantCheck,
  loadCustomRole,
  parseCustomRolePermissions,
  roleNameTaken,
} from "@/lib/permissions/team";

type Params = { params: Promise<{ id: string }> };

const ROLE_NOT_FOUND = "Rolle nicht gefunden";

/** Why a role name is refused, in German: zod's own sentence for a missing name is English (W-119). */
function roleNameMessage(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") return "Bitte geben Sie einen Namen ein.";
  return "Der Name darf höchstens 100 Zeichen lang sein.";
}

/**
 * PATCH /api/admin/roles/[id]   { name?, description?, permissions? }
 * Edit a custom role. The change applies to every member who has the role,
 * from their next request on.
 */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await authorize("roles.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const role = await loadCustomRole(ctx.restaurantId, id);
  if (!role) return notFound(ROLE_NOT_FOUND);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return apiError("INVALID_JSON");
  }

  const updates: Partial<typeof customRoles.$inferInsert> = {};
  if (body.name !== undefined) {
    const name = customRoleNameSchema.safeParse(body.name);
    if (!name.success) {
      return validationError({ name: roleNameMessage(body.name) });
    }
    updates.name = name.data;
  }
  if (body.description !== undefined) {
    const description = customRoleDescriptionSchema.safeParse(body.description);
    if (!description.success) {
      return validationError({ description: "Die Beschreibung ist zu lang." });
    }
    updates.description = description.data;
  }
  let permissions = role.permissions;
  if (body.permissions !== undefined) {
    const parsed = parseCustomRolePermissions(body.permissions);
    if (parsed instanceof Response) return parsed;
    permissions = parsed;
    updates.permissions = parsed;
  }
  if (Object.keys(updates).length === 0) {
    return apiError("NO_CHANGES");
  }

  // The caller must cover the role as it is and as it will be: otherwise
  // somebody could take apart, or build up, a role that is above them.
  const denied = grantCheck(ctx.permissions, [...role.permissions, ...permissions]);
  if (denied) return denied;

  try {
    const [updated] = await db
      .update(customRoles)
      .set({ ...updates, updatedAt: new Date() })
      .where(and(eq(customRoles.id, role.id), eq(customRoles.restaurantId, ctx.restaurantId)))
      .returning();
    if (!updated) return notFound(ROLE_NOT_FOUND);

    // The permission list as what was added and what was taken away.
    const added = permissions.filter((p) => !role.permissions.includes(p));
    const removed = role.permissions.filter((p) => !permissions.includes(p));
    const permissionChanges = [
      ...(added.length > 0 ? change("permissionsAdded", null, added) : []),
      ...(removed.length > 0 ? change("permissionsRemoved", removed, null) : []),
    ];
    await recordEvent(ctx, {
      action: "role.updated",
      entity: { type: "role", id: updated.id, label: updated.name },
      changes: [...diff(role, updated, ["name", "description"]), ...permissionChanges],
      // Everybody who has the role holds something else now.
      reauthorize: { everyone: true },
    });

    return Response.json({
      id: updated.id,
      name: updated.name,
      description: updated.description,
      permissions,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return roleNameTaken();
    throw err;
  }
}

/**
 * DELETE /api/admin/roles/[id]
 * Delete a custom role that nobody has any more.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await authorize("roles.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const role = await loadCustomRole(ctx.restaurantId, id);
  if (!role) return notFound(ROLE_NOT_FOUND);

  const denied = grantCheck(ctx.permissions, role.permissions);
  if (denied) return denied;

  const [{ members }] = await db
    .select({ members: sql<number>`count(*)::int` })
    .from(userRestaurants)
    .where(eq(userRestaurants.customRoleId, role.id));
  if (members > 0) {
    return Response.json(
      {
        error:
          members === 1
            ? "Eine Person hat diese Rolle noch. Bitte weisen Sie ihr zuerst eine andere Rolle zu."
            : `${members} Personen haben diese Rolle noch. Bitte weisen Sie ihnen zuerst eine andere Rolle zu.`,
        code: "ROLE_IN_USE",
        members,
      },
      { status: 409 },
    );
  }

  await db
    .delete(customRoles)
    .where(and(eq(customRoles.id, role.id), eq(customRoles.restaurantId, ctx.restaurantId)));

  await recordEvent(ctx, {
    action: "role.deleted",
    entity: { type: "role", id: role.id, label: role.name },
    reauthorize: { everyone: true },
  });

  return Response.json({ success: true });
}
