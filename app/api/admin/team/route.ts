import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  customRoles,
  passwordResetTokens,
  staffDevices,
  userRestaurants,
  users,
} from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors, validationError } from "@/lib/api-errors";
import { membershipPermissions } from "@/lib/permissions/access";
import { missingFrom } from "@/lib/permissions/catalogue";
import { roleLabel } from "@/lib/permissions/roles";
import { recordEvent, change } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import {
  DEFAULT_MEMBER_ROLE,
  describeAssignableRoles,
  grantCheck,
  listCustomRoles,
  membershipColumns,
  permissionsOfChoice,
  resolveRoleChoice,
} from "@/lib/permissions/team";
import {
  createInvitation,
  invitationPermissions,
  invitationRoleLabel,
  invitationState,
  isMemberAddress,
  listInvitations,
  mailInvitation,
  pruneInvitations,
} from "@/lib/team-invitations";

/**
 * GET /api/admin/team
 * The people who work in the active restaurant, with their role there, the
 * invitations that are open, expired or declined, and the roles the caller
 * may hand out.
 */
export async function GET() {
  const ctx = await authorize("staff.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select({
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      lastLoginAt: users.lastLoginAt,
      role: userRestaurants.role,
      memberSince: userRestaurants.createdAt,
      customRoleId: customRoles.id,
      customRoleName: customRoles.name,
      customRolePermissions: customRoles.permissions,
      pendingInvite: sql<boolean>`exists (
        select 1 from ${passwordResetTokens}
        where ${passwordResetTokens.userId} = ${users.id}
          and ${passwordResetTokens.purpose} = 'invite'
          and ${passwordResetTokens.usedAt} is null
      )`,
      // An invitation link works for 72 hours. Afterwards the person is
      // still "invited", but the link in their mail is dead.
      inviteUsable: sql<boolean>`exists (
        select 1 from ${passwordResetTokens}
        where ${passwordResetTokens.userId} = ${users.id}
          and ${passwordResetTokens.purpose} = 'invite'
          and ${passwordResetTokens.usedAt} is null
          and ${passwordResetTokens.expiresAt} > now()
      )`,
      deviceCount: sql<number>`(
        select count(*)::int from ${staffDevices}
        where ${staffDevices.userId} = ${users.id}
          and ${staffDevices.restaurantId} = ${userRestaurants.restaurantId}
      )`,
    })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .where(eq(userRestaurants.restaurantId, ctx.restaurantId))
    .orderBy(userRestaurants.createdAt, users.id);

  const mayManage = ctx.can("staff.manage");
  const members = rows.map((r) => {
    const permissions = membershipPermissions(r);
    return {
      userId: r.userId,
      firstName: r.firstName,
      lastName: r.lastName,
      email: r.email,
      role: r.customRoleId ? "custom" : r.role,
      roleLabel: r.customRoleId ? (r.customRoleName ?? "") : roleLabel(r.role),
      customRole: r.customRoleId ? { id: r.customRoleId, name: r.customRoleName ?? "" } : null,
      memberSince: r.memberSince,
      lastLoginAt: r.lastLoginAt,
      pendingInvite: r.pendingInvite,
      inviteExpired: r.pendingInvite && !r.inviteUsable,
      deviceCount: r.deviceCount,
      isSelf: r.userId === ctx.user.id,
      // The server decides again on every change; this only saves the UI
      // from offering buttons that would be refused.
      manageable:
        mayManage && r.userId !== ctx.user.id && missingFrom(permissions, ctx.permissions).length === 0,
    };
  });

  // Old answers and long-dead links are not kept (they name people who may
  // never have had anything to do with the restaurant).
  await pruneInvitations(ctx.restaurantId).catch(() => undefined);
  const invitationRows = await listInvitations(ctx.restaurantId);
  const inviterIds = [...new Set(invitationRows.map((i) => i.invitedBy).filter((id): id is string => !!id))];
  const inviters = inviterIds.length
    ? await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
        .from(users)
        .where(inArray(users.id, inviterIds))
    : [];
  const inviterName = new Map(inviters.map((u) => [u.id, personName(u)]));
  const invitations = invitationRows.map((i) => ({
    id: i.id,
    firstName: i.firstName,
    lastName: i.lastName,
    email: i.email,
    role: i.customRoleId ? "custom" : i.role,
    roleLabel: invitationRoleLabel(i),
    customRole: i.customRoleId ? { id: i.customRoleId, name: i.customRoleName ?? "" } : null,
    // "pending", "expired" or "declined".
    state: invitationState(i),
    sentAt: i.sentAt,
    expiresAt: i.expiresAt,
    respondedAt: i.respondedAt,
    invitedBy: i.invitedBy ? (inviterName.get(i.invitedBy) ?? null) : null,
    manageable: mayManage && missingFrom(invitationPermissions(i), ctx.permissions).length === 0,
  }));

  const custom = await listCustomRoles(ctx.restaurantId);
  return Response.json({
    members,
    invitations,
    roles: describeAssignableRoles(ctx.permissions),
    customRoles: custom.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      permissions: c.permissions,
      memberCount: c.memberCount,
      assignable: missingFrom(c.permissions, ctx.permissions).length === 0,
    })),
  });
}

const inviteSchema = z.object({
  firstName: z.string().trim().min(1, "Vorname ist erforderlich").max(100),
  lastName: z.string().trim().min(1, "Nachname ist erforderlich").max(100),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "E-Mail ist erforderlich")
    .max(254)
    .email("E-Mail-Adresse ist ungültig"),
  role: z.string().optional(),
  customRoleId: z.string().nullable().optional(),
});

/**
 * POST /api/admin/team   { firstName, lastName, email, role | customRoleId }
 * Invite somebody into the active restaurant. Always the same: a pending
 * invitation and one mail, whether or not the address has an account. The
 * membership (and, without an account, the account) exists once the person
 * has accepted (app/api/auth/team-invitation). The caller can only offer a
 * role whose permissions they hold themselves.
 */
export async function POST(request: Request) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  // Every invitation mails a stranger; keep that from being done in bulk.
  const limit = await rateLimitDb(`team-invite:${ctx.user.id}`, 30, 60 * 60 * 1000);
  if (!limit.ok) {
    return apiError("RATE_LIMITED", {
      error: "Zu viele Einladungen in kurzer Zeit. Bitte versuchen Sie es später erneut.",
    });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) {
    // The first field's message in German, also where the validator would
    // write its own English ("Invalid input: expected string, …").
    const errors = fieldErrors(parsed.error);
    return validationError(errors, { error: Object.values(errors)[0] });
  }
  const data = parsed.data;

  const choice = await resolveRoleChoice(ctx.restaurantId, {
    role: data.role ?? (data.customRoleId ? undefined : DEFAULT_MEMBER_ROLE),
    customRoleId: data.customRoleId,
  });
  if (choice instanceof Response) return choice;

  const denied = grantCheck(ctx.permissions, permissionsOfChoice(choice));
  if (denied) return denied;

  const columns = membershipColumns(choice);
  // The role as the audit entry and the mail name it.
  const roleName = choice.kind === "custom" ? choice.name : roleLabel(choice.role);

  // The team list shows every member with their address, so this tells the
  // caller nothing new. Whether the address has an account anywhere else is
  // never looked at here.
  if (await isMemberAddress(ctx.restaurantId, data.email)) {
    return apiError("ALREADY_MEMBER");
  }

  const invitation = await db.transaction(async (tx) => {
    const created = await createInvitation(tx, {
      restaurantId: ctx.restaurantId,
      email: data.email,
      firstName: data.firstName,
      lastName: data.lastName,
      role: columns.role,
      customRoleId: columns.customRoleId,
      invitedBy: ctx.user.id,
    });
    if (!created) return null;
    await recordEvent(
      ctx,
      {
        action: "team.invitation.sent",
        entity: { type: "invitation", id: created.id, label: `${data.firstName} ${data.lastName}` },
        changes: change("role", null, roleName),
      },
      tx,
    );
    return created;
  });
  if (!invitation) return apiError("ALREADY_INVITED");

  const emailSent = await mailInvitation({
    email: data.email,
    firstName: data.firstName,
    restaurantName: ctx.restaurant.name,
    roleName,
    inviterName: personName(ctx.user),
    url: invitation.url,
  });
  return Response.json(
    { invitationId: invitation.id, email: data.email, expiresAt: invitation.expiresAt, emailSent },
    { status: 201 },
  );
}
