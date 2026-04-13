import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { requireAuth } from "@/lib/api-auth";

export async function POST(request: NextRequest) {
  const [user, errorRes] = await requireAuth();
  if (errorRes) return errorRes;

  const { currentPassword, newPassword } = await request.json();

  if (!currentPassword || !newPassword) {
    return Response.json({ error: "Bitte alle Felder ausfüllen" }, { status: 400 });
  }

  if (newPassword.length < 8) {
    return Response.json(
      { error: "Das neue Passwort muss mindestens 8 Zeichen lang sein" },
      { status: 400 }
    );
  }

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
  await db
    .update(users)
    .set({ passwordHash: newHash, updatedAt: new Date() })
    .where(eq(users.id, user.id));

  return Response.json({ success: true });
}
