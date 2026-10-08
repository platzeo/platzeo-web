import bcrypt from "bcryptjs";
import crypto from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  customRoles,
  passwordResetTokens,
  staffDevices,
  userRestaurants,
  users,
} from "@/lib/db/schema";
import { findUserByEmail, isUniqueViolation, sendInviteToUser } from "@/lib/account";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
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

/**
 * GET /api/admin/team
 * The people who work in the active restaurant, with their role there, and
 * the roles the caller may hand out.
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

  const custom = await listCustomRoles(ctx.restaurantId);
  return Response.json({
    members,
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
 * Add somebody to the active restaurant. A new address gets an account and an
 * invitation mail; an address that already has an account is attached with
 * the chosen role. The caller can only hand out a role whose permissions they
 * hold themselves.
 */
export async function POST(request: Request) {
  const ctx = await authorize("staff.manage");
  if (ctx instanceof Response) return ctx;

  // Adding somebody tells the caller whether an address has an account
  // (the person then shows up in the team). Keep that from being used to
  // probe addresses in bulk.
  const limit = await rateLimitDb(`team-invite:${ctx.user.id}`, 30, 60 * 60 * 1000);
  if (!limit.ok) {
    return apiError("RATE_LIMITED", {
      error: "Zu viele Einladungen in kurzer Zeit. Bitte versuchen Sie es später erneut.",
    });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return validationError(parsed.error, first?.message ? { error: first.message } : {});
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
  // The role as the audit entry names it.
  const roleName = choice.kind === "custom" ? choice.name : roleLabel(choice.role);
  const existing = await findUserByEmail(data.email);

  if (existing) {
    const [already] = await db
      .select({ userId: userRestaurants.userId })
      .from(userRestaurants)
      .where(
        and(
          eq(userRestaurants.userId, existing.id),
          eq(userRestaurants.restaurantId, ctx.restaurantId),
        ),
      )
      .limit(1);
    if (already) {
      return Response.json(
        { error: "Diese Person gehört bereits zum Team.", code: "ALREADY_MEMBER" },
        { status: 409 },
      );
    }
    const [added] = await db
      .insert(userRestaurants)
      .values({ userId: existing.id, restaurantId: ctx.restaurantId, ...columns })
      .onConflictDoNothing()
      .returning({ userId: userRestaurants.userId });
    // Nothing is recorded when a parallel request added the person first.
    if (added) {
      await recordEvent(ctx, {
        action: "team.member.added",
        entity: { type: "user", id: existing.id, label: personName(existing) },
        changes: change("role", null, roleName),
      });
    }
    // The name on file stays; the caller only supplied it for a new account.
    return Response.json(
      { userId: existing.id, email: existing.email, created: false, emailSent: false },
      { status: 201 },
    );
  }

  // The real password is set through the invitation link.
  const placeholderHash = await bcrypt.hash(crypto.randomUUID(), 12);
  let created: { id: string; email: string; firstName: string };
  try {
    created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          passwordHash: placeholderHash,
          // The account role only matters above the restaurant. It mirrors
          // the first membership so older screens show something sensible.
          role: columns.role,
          orgId: ctx.organisationId,
        })
        .returning({ id: users.id, email: users.email, firstName: users.firstName });
      await tx
        .insert(userRestaurants)
        .values({ userId: user.id, restaurantId: ctx.restaurantId, ...columns });
      await recordEvent(
        ctx,
        {
          action: "team.member.added",
          entity: { type: "user", id: user.id, label: `${data.firstName} ${data.lastName}` },
          changes: change("role", null, roleName),
          meta: { invited: true },
        },
        tx,
      );
      return user;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return Response.json(
        { error: "Diese Person gehört bereits zum Team.", code: "ALREADY_MEMBER" },
        { status: 409 },
      );
    }
    throw err;
  }

  const emailSent = await sendInviteToUser(created);
  return Response.json(
    { userId: created.id, email: created.email, created: true, emailSent },
    { status: 201 },
  );
}
