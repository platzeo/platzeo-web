import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { keepCurrentSession } from "@/lib/auth";
import { authorize } from "@/lib/permissions/authorize";
import { changePasswordApiSchema, zodFieldErrors } from "@/lib/validations";
import { setAccountPassword } from "@/lib/account";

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
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const parsed = changePasswordApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Bitte alle Felder ausfüllen", errors },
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
    return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
  }

  const valid = await bcrypt.compare(currentPassword, dbUser.passwordHash);
  if (!valid) {
    return Response.json({ error: "Aktuelles Passwort ist falsch" }, { status: 400 });
  }

  const newHash = await bcrypt.hash(newPassword, 12);
  const sessionVersion = await setAccountPassword(user.id, newHash);
  await keepCurrentSession(user.id, sessionVersion);

  return Response.json({ success: true });
}
