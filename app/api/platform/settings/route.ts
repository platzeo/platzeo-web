import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { authorize } from "@/lib/permissions/authorize";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { accountUpdateApiSchema } from "@/lib/validations";
import { apiError, fieldErrors, readJson, validationError } from "@/lib/api-errors";
import { recordEvent, touched } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { pendingEmailChange, requestEmailChange } from "@/lib/email-change";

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

/**
 * GET /api/platform/settings - the caller's own account. `pendingEmail` is
 * the new login address that still waits for its confirmation, or null.
 */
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
    return apiError("NOT_FOUND", { error: "Nutzer nicht gefunden" });
  }

  return Response.json({ ...dbUser, pendingEmail: await pendingEmailChange(user.id) });
}

/**
 * PUT /api/platform/settings - update own name / ask for a new login e-mail.
 *
 * The login e-mail is the key to the account (password resets go there), so
 * changing it needs the current password, and it does not change here: a
 * link goes to the new address, and only opening it makes the new address
 * the login (lib/email-change.ts). The old address is told and can object.
 * Until then the answer carries the old address and `pendingEmail`.
 *
 * The answer is the same whether or not the new address already belongs to
 * another account; such a change simply never gets confirmed.
 *
 * While one change waits for its confirmation a second one is refused with
 * 409 EMAIL_CHANGE_PENDING (the person cancels the first one with
 * DELETE /api/platform/settings/email-change): the old address can undo a
 * change for seven days, and a chain of changes must not get around that.
 *
 * A paired staff-app device cannot call this at all: `authorize("self")`
 * refuses device tokens.
 */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const user = ctx.user;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = accountUpdateApiSchema.safeParse(body);
  if (!parsed.success) return validationError(fieldErrors(parsed.error));
  const data = parsed.data;

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (data.firstName !== undefined) updates.firstName = data.firstName;
  if (data.lastName !== undefined) updates.lastName = data.lastName;

  const newEmail = data.email !== undefined && data.email !== user.email ? data.email : null;
  if (newEmail) {
    const attempts = await rateLimitDb(`account-email:${user.id}`, 10, 15 * 60 * 1000);
    if (!attempts.ok) {
      return apiError("RATE_LIMITED", { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut." });
    }
    const currentPassword = body.currentPassword;
    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      return apiError("PASSWORD_REQUIRED", {
        errors: { currentPassword: "Aktuelles Passwort ist erforderlich" },
      });
    }
    const [account] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
      return apiError("PASSWORD_WRONG", {
        errors: { currentPassword: "Aktuelles Passwort ist falsch" },
      });
    }
    // Refused before anything is saved, the name included.
    const waiting = await pendingEmailChange(user.id);
    if (waiting) return apiError("EMAIL_CHANGE_PENDING", { pendingEmail: waiting });
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning(ownColumns);

  if (!updated) {
    return apiError("NOT_FOUND", { error: "Nutzer nicht gefunden" });
  }
  await recordEvent(ctx, {
    action: "account.updated",
    restaurantId: null,
    organisationId: updated.orgId,
    entity: { type: "user", id: updated.id, label: personName(updated) },
    changes: touched(user, updated, ["firstName", "lastName"]),
  });

  if (!newEmail) {
    return Response.json({ ...updated, pendingEmail: await pendingEmailChange(user.id) });
  }

  const started = await requestEmailChange(
    { id: updated.id, email: updated.email, firstName: updated.firstName },
    newEmail,
  );
  // Another request of the same account got in between.
  if (!started.ok) return apiError("EMAIL_CHANGE_PENDING", { pendingEmail: started.pending });
  const { pending, mailed } = started;
  // The entry says that a change was asked for, never to which address.
  await recordEvent(ctx, {
    action: "account.email_change.requested",
    restaurantId: null,
    organisationId: updated.orgId,
    entity: { type: "user", id: updated.id, label: personName(updated) },
  });
  return Response.json({ ...updated, pendingEmail: pending, emailChangeRequested: true, mailed });
}
