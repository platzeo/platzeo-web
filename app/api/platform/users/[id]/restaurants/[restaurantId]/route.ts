import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { recordAccessEvent } from "@/lib/permissions/audit";
import {
  changeMemberRole,
  lastOwner,
  removeMember,
  resolveRoleChoice,
} from "@/lib/permissions/team";
import { loadManagedUser, restaurantInScope } from "@/lib/account";

type Ctx = { params: Promise<{ id: string; restaurantId: string }> };

/**
 * PATCH - change the role a user has inside one restaurant. Body `{ role }`
 * (a restaurant-level role) or `{ customRoleId }` (a custom role of that
 * restaurant). The last owner of a restaurant cannot be demoted.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const scope = await authorize(["platform.memberships.manage", "org.memberships.manage"]);
  if (scope instanceof Response) return scope;

  const { id, restaurantId } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (!(await restaurantInScope(scope, restaurantId))) {
    return Response.json({ error: "Restaurant nicht gefunden" }, { status: 404 });
  }

  // Restaurant-level roles only: a membership never carries a platform or
  // organisation role, whoever asks.
  const choice = await resolveRoleChoice(restaurantId, body as Record<string, unknown>);
  if (choice instanceof Response) return choice;

  const result = await changeMemberRole(restaurantId, target.id, choice);
  if (result === "not_found") {
    return Response.json({ error: "Zuweisung nicht gefunden" }, { status: 404 });
  }
  if (result === "last_owner") return lastOwner();

  recordAccessEvent({
    action: "membership.role",
    actorUserId: scope.user.id,
    restaurantId,
    targetUserId: target.id,
    detail: choice.kind === "builtin" ? { role: choice.role } : { customRoleId: choice.customRoleId },
  });

  return Response.json({
    userId: target.id,
    restaurantId,
    role: choice.kind === "builtin" ? choice.role : "custom",
    customRoleId: choice.kind === "custom" ? choice.customRoleId : null,
  });
}

/**
 * DELETE - detach a user from a restaurant. Their staff-app devices and
 * connected apps for that restaurant stop working at once. The last owner
 * cannot be detached.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const scope = await authorize(["platform.memberships.manage", "org.memberships.manage"]);
  if (scope instanceof Response) return scope;

  const { id, restaurantId } = await params;

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (!(await restaurantInScope(scope, restaurantId))) {
    return Response.json({ error: "Restaurant nicht gefunden" }, { status: 404 });
  }

  const result = await removeMember(restaurantId, target.id);
  if (result === "not_found") {
    return Response.json({ error: "Zuweisung nicht gefunden" }, { status: 404 });
  }
  if (result === "last_owner") return lastOwner();

  recordAccessEvent({
    action: "membership.remove",
    actorUserId: scope.user.id,
    restaurantId,
    targetUserId: target.id,
  });

  return Response.json({ success: true });
}
