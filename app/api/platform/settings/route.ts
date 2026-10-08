import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { authorize } from "@/lib/permissions/authorize";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { accountUpdateApiSchema, zodFieldErrors } from "@/lib/validations";
import { isUniqueViolation } from "@/lib/account";
import { recordEvent, touched } from "@/lib/events";
import { personName } from "@/lib/events/actor";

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
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const user = ctx.user;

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

/**
 * PUT /api/platform/settings - update own name / login e-mail.
 *
 * The login e-mail is the key to the account (password resets go there), so
 * changing it needs the current password. A paired staff-app device cannot
 * call this at all: `authorize("self")` refuses device tokens.
 */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const user = ctx.user;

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

  if (data.email !== undefined && data.email !== user.email) {
    const attempts = await rateLimitDb(`account-email:${user.id}`, 10, 15 * 60 * 1000);
    if (!attempts.ok) {
      return Response.json(
        { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut." },
        { status: 429 },
      );
    }
    const currentPassword =
      body && typeof body === "object" ? (body as { currentPassword?: unknown }).currentPassword : null;
    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      return Response.json(
        {
          error: "Bitte geben Sie Ihr aktuelles Passwort ein, um die E-Mail-Adresse zu ändern.",
          code: "PASSWORD_REQUIRED",
          errors: { currentPassword: "Aktuelles Passwort ist erforderlich" },
        },
        { status: 400 },
      );
    }
    const [account] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
      return Response.json(
        {
          error: "Aktuelles Passwort ist falsch",
          code: "PASSWORD_WRONG",
          errors: { currentPassword: "Aktuelles Passwort ist falsch" },
        },
        { status: 400 },
      );
    }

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
    await recordEvent(ctx, {
      action: "account.updated",
      restaurantId: null,
      organisationId: updated.orgId,
      entity: { type: "user", id: updated.id, label: personName(updated) },
      changes: touched(user, updated, ["firstName", "lastName", "email"]),
    });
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
