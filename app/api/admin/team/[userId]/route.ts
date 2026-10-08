import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { recordEvent, change } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { roleLabel } from "@/lib/permissions/roles";
import {
  canManageMember,
  cannotManageMember,
  changeMemberRole,
  grantCheck,
  lastOwner,
  loadMember,
  permissionsOfChoice,
  removeMember,
  resolveRoleChoice,
} from "@/lib/permissions/team";

type Params = { params: Promise<{ userId: string }> };

const MEMBER_NOT_FOUND = "Diese Person gehört nicht zum Team.";

/** The member's full name, as audit entries show it. Never fails the request. */
async function memberName(userId: string): Promise<string> {
  try {
    const [row] = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return personName(row);
  } catch {
    return personName(null);
  }
}

/**
 * PATCH /api/admin/team/[userId]   { role } or { customRoleId }
 * Change the role a member has in the active restaurant.
 */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  const { userId } = await params;
  const member = await loadMember(ctx.restaurantId, userId);
  // A user of another restaurant is "not in this team", like an unknown id.
  if (!member) return notFound(MEMBER_NOT_FOUND);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return apiError("INVALID_JSON");
  }
  const choice = await resolveRoleChoice(ctx.restaurantId, body as Record<string, unknown>);
  if (choice instanceof Response) return choice;

  if (userId === ctx.user.id) {
    return Response.json(
      { error: "Sie können Ihre eigene Rolle nicht ändern.", code: "OWN_ROLE" },
      { status: 400 },
    );
  }
  // Not above the caller before the change, and not above the caller after.
  if (!canManageMember(ctx.permissions, member)) return cannotManageMember();
  const denied = grantCheck(ctx.permissions, permissionsOfChoice(choice));
  if (denied) return denied;

  const result = await changeMemberRole(ctx.restaurantId, userId, choice);
  if (result === "not_found") return notFound(MEMBER_NOT_FOUND);
  if (result === "last_owner") return lastOwner();

  await recordEvent(ctx, {
    action: "team.member.role_changed",
    entity: { type: "user", id: userId, label: await memberName(userId) },
    changes: change(
      "role",
      member.customRoleId ? (member.customRoleName ?? "") : roleLabel(member.role),
      choice.kind === "custom" ? choice.name : roleLabel(choice.role),
    ),
    reauthorize: { userId },
  });

  return Response.json({
    userId,
    role: choice.kind === "builtin" ? choice.role : "custom",
    customRole:
      choice.kind === "custom" ? { id: choice.customRoleId, name: choice.name } : null,
  });
}

/**
 * DELETE /api/admin/team/[userId]
 * Remove a member from the active restaurant. Their staff-app devices for
 * this restaurant stop working at once. The account itself stays.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  const { userId } = await params;
  const member = await loadMember(ctx.restaurantId, userId);
  if (!member) return notFound(MEMBER_NOT_FOUND);

  if (userId === ctx.user.id) {
    return Response.json(
      { error: "Sie können sich nicht selbst aus dem Team entfernen.", code: "OWN_MEMBERSHIP" },
      { status: 400 },
    );
  }
  if (!canManageMember(ctx.permissions, member)) return cannotManageMember();

  const result = await removeMember(ctx.restaurantId, userId);
  if (result === "not_found") return notFound(MEMBER_NOT_FOUND);
  if (result === "last_owner") return lastOwner();

  await recordEvent(ctx, {
    action: "team.member.removed",
    entity: { type: "user", id: userId, label: await memberName(userId) },
    reauthorize: { userId },
  });

  return Response.json({ success: true });
}
