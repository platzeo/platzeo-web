import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { eq, and, gt, isNull } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { hashToken } from "@/lib/security";
import { setAccountPassword } from "@/lib/account";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

const resetSchema = z.object({
  token: z.string().min(16).max(256),
  password: z.string().min(8, "Passwort muss mindestens 8 Zeichen lang sein"),
});

export async function POST(request: Request) {
  const body = await request.json();

  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Eingabe", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { token, password } = parsed.data;

  // Find valid token
  const [resetToken] = await db
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.token, hashToken(token)),
        gt(passwordResetTokens.expiresAt, new Date()),
        isNull(passwordResetTokens.usedAt)
      )
    )
    .limit(1);

  if (!resetToken) {
    return Response.json(
      { error: "Dieser Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an." },
      { status: 400 }
    );
  }

  // Hash new password and update user
  const passwordHash = await bcrypt.hash(password, 12);

  // Stores the hash, burns this and every other outstanding invite/reset
  // link, and ends every session that was signed in with the old password.
  await setAccountPassword(resetToken.userId, passwordHash);

  // Who it was, for the audit entry. Read after the change: it never stops it.
  const [user] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.id, resetToken.userId))
    .limit(1)
    .catch(() => []);
  if (user) {
    await recordEvent(
      { user },
      {
        // An invitation link opened on this page activates the account.
        action: resetToken.purpose === "invite" ? "auth.invite_accepted" : "auth.password_reset",
        restaurantId: null,
        organisationId: user.orgId,
        entity: { type: "user", id: user.id, label: personName(user) },
      },
    );
  }

  return Response.json({ message: "Passwort erfolgreich geändert." });
}
