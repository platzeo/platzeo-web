import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { keepCurrentSession } from "@/lib/auth";
import { authorize } from "@/lib/permissions/authorize";
import { changePasswordApiSchema } from "@/lib/validations";
import { setAccountPassword } from "@/lib/account";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * POST /api/platform/settings/password - change own password.
 * Every other session of the account ends: other browsers, paired staff-app
 * devices and connected apps. The session that made the change stays.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const user = ctx.user;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = changePasswordApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Bitte alle Felder ausfüllen", errors, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }
  const { currentPassword, newPassword } = parsed.data;

  const [dbUser] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (!dbUser) {
    return Response.json({ error: "Nutzer nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }

  // The same limit as for changing the login e-mail: a session left open on
  // a shared computer must not be a way to guess the password.
  const limit = await rateLimitDb(`account-password:${user.id}`, 10, 15 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      {
        error: "Zu viele Versuche. Bitte warten Sie einige Minuten und versuchen Sie es erneut.",
        code: "RATE_LIMITED",
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const valid = await bcrypt.compare(currentPassword, dbUser.passwordHash);
  if (!valid) {
    return Response.json({ error: "Aktuelles Passwort ist falsch", code: "PASSWORD_WRONG" }, { status: 400 });
  }

  // Nothing would change, but every other session and device would be signed
  // out for it.
  if (newPassword === currentPassword) {
    return Response.json(
      {
        error: "Das neue Passwort muss sich vom aktuellen unterscheiden.",
        code: "PASSWORD_UNCHANGED",
        errors: { newPassword: "Das neue Passwort muss sich vom aktuellen unterscheiden." },
      },
      { status: 400 },
    );
  }

  const newHash = await bcrypt.hash(newPassword, 12);
  const sessionVersion = await setAccountPassword(user.id, newHash);
  await keepCurrentSession(user.id, sessionVersion);

  await recordEvent(ctx, {
    action: "auth.password_changed",
    restaurantId: null,
    organisationId: user.orgId,
    entity: { type: "user", id: user.id, label: personName(user) },
  });

  return Response.json({ success: true });
}
