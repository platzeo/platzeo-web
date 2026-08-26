import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users, organisations } from "@/lib/db/schema";
import { and, eq, ne, sql } from "drizzle-orm";
import { requirePlatformScope } from "@/lib/api-auth";
import { userUpdateApiSchema, zodFieldErrors } from "@/lib/validations";
import {
  assignableRoles,
  isUniqueViolation,
  loadManagedUser,
  organisationInScope,
} from "@/lib/account";

const userColumns = {
  id: users.id,
  firstName: users.firstName,
  lastName: users.lastName,
  email: users.email,
  role: users.role,
  orgId: users.orgId,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
} as const;

/** Count how many platform admins exist other than `exceptId`. */
async function otherPlatformAdminCount(exceptId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, "platform_admin"), ne(users.id, exceptId)));
  return row?.count ?? 0;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id, "read");
  if (targetErr) return targetErr;

  const [row] = await db
    .select({ ...userColumns, orgName: organisations.name })
    .from(users)
    .leftJoin(organisations, eq(users.orgId, organisations.id))
    .where(eq(users.id, target.id))
    .limit(1);

  return Response.json(row);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const parsed = userUpdateApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };

  if (data.firstName !== undefined) updates.firstName = data.firstName;
  if (data.lastName !== undefined) updates.lastName = data.lastName;

  if (data.email !== undefined && data.email !== target.email) {
    const [clash] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, data.email), ne(users.id, id)))
      .limit(1);
    if (clash) {
      return Response.json(
        { error: "Diese E-Mail-Adresse wird bereits verwendet" },
        { status: 409 }
      );
    }
    updates.email = data.email;
  }

  if (data.orgId !== undefined) {
    if (scope.orgId) {
      // Org owners cannot move accounts between organisations.
      if (data.orgId !== scope.orgId) {
        return Response.json(
          { error: "Sie können die Organisation nicht ändern" },
          { status: 403 }
        );
      }
    } else if (data.orgId && !(await organisationInScope(scope, data.orgId))) {
      return Response.json({ error: "Organisation nicht gefunden" }, { status: 400 });
    }
    updates.orgId = data.orgId;
  }

  if (data.role !== undefined && data.role !== target.role) {
    if (!assignableRoles(scope).includes(data.role)) {
      return Response.json(
        { error: "Diese Rolle dürfen Sie nicht vergeben" },
        { status: 403 }
      );
    }
    // Never let the last platform admin be demoted out of the role.
    if (target.role === "platform_admin") {
      const others = await otherPlatformAdminCount(id);
      if (others === 0) {
        return Response.json(
          { error: "Der letzte Plattform-Administrator kann nicht herabgestuft werden" },
          { status: 409 }
        );
      }
    }
    updates.role = data.role;
  }

  try {
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning(userColumns);
    return Response.json(updated);
  } catch (err) {
    if (isUniqueViolation(err)) {
      return Response.json(
        { error: "Diese E-Mail-Adresse wird bereits verwendet" },
        { status: 409 }
      );
    }
    throw err;
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;

  if (id === scope.user.id) {
    return Response.json(
      { error: "Sie können Ihr eigenes Konto nicht löschen" },
      { status: 409 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  if (target.role === "platform_admin") {
    const others = await otherPlatformAdminCount(id);
    if (others === 0) {
      return Response.json(
        { error: "Der letzte Plattform-Administrator kann nicht gelöscht werden" },
        { status: 409 }
      );
    }
  }

  // Memberships and tokens cascade via FK.
  await db.delete(users).where(eq(users.id, id));

  return Response.json({ success: true });
}
