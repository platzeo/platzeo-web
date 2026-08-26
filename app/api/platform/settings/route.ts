import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { requireAuth } from "@/lib/api-auth";
import { accountUpdateApiSchema, zodFieldErrors } from "@/lib/validations";
import { isUniqueViolation } from "@/lib/account";

const ownColumns = {
  id: users.id,
  firstName: users.firstName,
  lastName: users.lastName,
  email: users.email,
  role: users.role,
  orgId: users.orgId,
  createdAt: users.createdAt,
  lastLoginAt: users.lastLoginAt,
} as const;

/** GET /api/platform/settings - the caller's own account. */
export async function GET() {
  const [user, errorRes] = await requireAuth();
  if (errorRes) return errorRes;

  const [dbUser] = await db
    .select(ownColumns)
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (!dbUser) {
    return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
  }

  return Response.json(dbUser);
}

/** PUT /api/platform/settings - update own name / login e-mail. */
export async function PUT(request: NextRequest) {
  const [user, errorRes] = await requireAuth();
  if (errorRes) return errorRes;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const parsed = accountUpdateApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (data.firstName !== undefined) updates.firstName = data.firstName;
  if (data.lastName !== undefined) updates.lastName = data.lastName;

  if (data.email !== undefined) {
    const [clash] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, data.email), ne(users.id, user.id)))
      .limit(1);
    if (clash) {
      return Response.json(
        { error: "Diese E-Mail-Adresse wird bereits verwendet" },
        { status: 409 }
      );
    }
    updates.email = data.email;
  }

  try {
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, user.id))
      .returning(ownColumns);

    if (!updated) {
      return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
    }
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
