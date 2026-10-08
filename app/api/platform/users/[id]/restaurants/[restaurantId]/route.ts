import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { roleLabel } from "@/lib/permissions/roles";
import {
  changeMemberRole,
  lastOwner,
  loadMember,
  removeMember,
  resolveRoleChoice,
} from "@/lib/permissions/team";
import { change, recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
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
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const restaurant = await restaurantInScope(scope, restaurantId);
  if (!restaurant) {
    return Response.json({ error: "Restaurant nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }

  // Restaurant-level roles only: a membership never carries a platform or
  // organisation role, whoever asks.
  const choice = await resolveRoleChoice(restaurantId, body as Record<string, unknown>);
  if (choice instanceof Response) return choice;

  // The role before, for the audit entry.
  const member = await loadMember(restaurantId, target.id).catch(() => null);

  const result = await changeMemberRole(restaurantId, target.id, choice);
  if (result === "not_found") {
    return Response.json({ error: "Zuweisung nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }
  if (result === "last_owner") return lastOwner();

  await recordEvent(scope, {
    action: "platform.membership.changed",
    restaurantId: restaurant.id,
    organisationId: restaurant.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
    changes: change(
      "role",
      member ? (member.customRoleId ? (member.customRoleName ?? "") : roleLabel(member.role)) : null,
      choice.kind === "custom" ? choice.name : roleLabel(choice.role),
    ),
    reauthorize: { userId: target.id },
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

  const restaurant = await restaurantInScope(scope, restaurantId);
  if (!restaurant) {
    return Response.json({ error: "Restaurant nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }

  const result = await removeMember(restaurantId, target.id);
  if (result === "not_found") {
    return Response.json({ error: "Zuweisung nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }
  if (result === "last_owner") return lastOwner();

  await recordEvent(scope, {
    action: "platform.membership.removed",
    restaurantId: restaurant.id,
    organisationId: restaurant.orgId,
    entity: { type: "user", id: target.id, label: personName(target) },
    reauthorize: { userId: target.id },
  });

  return Response.json({ success: true });
}
