import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { eq, and, gt, isNull } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { hashToken } from "@/lib/security";
import { setAccountPassword } from "@/lib/account";
import { issueLoginTicket, markEmailVerified } from "@/lib/sign-in-links";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

const resetSchema = z.object({
  token: z.string().min(16).max(256),
  password: z
    .string()
    .min(8, "Passwort muss mindestens 8 Zeichen lang sein")
    .max(200, "Passwort darf höchstens 200 Zeichen lang sein"),
});

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Ungültige Eingabe" }, { status: 400 });
  }

  const invalid = () =>
    Response.json(
      { error: "Dieser Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an." },
      { status: 400 }
    );

  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    // A token of the wrong shape is a broken link, not a wrong entry: say
    // what the person can do about it (V2A-207).
    if (fieldErrors.token) return invalid();
    return Response.json(
      { error: fieldErrors.password?.[0] ?? "Ungültige Eingabe", details: fieldErrors },
      { status: 400 }
    );
  }

  const { token, password } = parsed.data;

  // Find valid token. Only links issued for a reset count: an invitation
  // link belongs to /invite and is refused here like an unknown one.
  const [resetToken] = await db
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.token, hashToken(token)),
        eq(passwordResetTokens.purpose, "reset"),
        gt(passwordResetTokens.expiresAt, new Date()),
        isNull(passwordResetTokens.usedAt)
      )
    )
    .limit(1);

  if (!resetToken) return invalid();

  // Hash new password and update user
  const passwordHash = await bcrypt.hash(password, 12);

  // Claim the link in one statement: of two requests with the same link only
  // one sets a password.
  const [claimed] = await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.id, resetToken.id), isNull(passwordResetTokens.usedAt)))
    .returning({ id: passwordResetTokens.id });
  if (!claimed) return invalid();

  // Stores the hash, burns every other outstanding invite/reset link, and
  // ends every session that was signed in with the old password.
  await setAccountPassword(resetToken.userId, passwordHash);
  // The link came to the mailbox.
  await markEmailVerified(resetToken.userId);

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
        action: "auth.password_reset",
        restaurantId: null,
        organisationId: user.orgId,
        entity: { type: "user", id: user.id, label: personName(user) },
      },
    );
  }

  // The form signs in with it, so nobody types the new password twice.
  const ticket = await issueLoginTicket(resetToken.userId);
  return Response.json({ message: "Passwort erfolgreich geändert.", ticket });
}
