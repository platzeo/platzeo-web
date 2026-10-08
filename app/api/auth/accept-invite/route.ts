import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq, and, gt, isNull } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { hashToken } from "@/lib/security";
import { setAccountPassword } from "@/lib/account";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

const acceptSchema = z.object({
  token: z.string().min(16).max(256),
  password: z.string().min(8, "Passwort muss mindestens 8 Zeichen lang sein"),
});

export async function POST(request: Request) {
  const body = await request.json();

  const parsed = acceptSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Eingabe", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { token, password } = parsed.data;

  // Find valid token
  const [inviteToken] = await db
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

  if (!inviteToken) {
    return Response.json(
      { error: "Dieser Einladungslink ist ungültig oder abgelaufen. Bitte wenden Sie sich an Ihren Administrator." },
      { status: 400 }
    );
  }

  // Get user info for the response
  const [user] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.id, inviteToken.userId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "Benutzer nicht gefunden" }, { status: 404 });
  }

  // Hash new password and update user
  const passwordHash = await bcrypt.hash(password, 12);

  // Stores the hash, burns this and every other outstanding invite/reset
  // link, and ends every session that was signed in with the old password
  // (this route accepts reset links too).
  await setAccountPassword(inviteToken.userId, passwordHash);

  await recordEvent(
    { user },
    {
      // A reset link opened on this page sets a new password, it activates nothing.
      action: inviteToken.purpose === "invite" ? "auth.invite_accepted" : "auth.password_reset",
      restaurantId: null,
      organisationId: user.orgId,
      entity: { type: "user", id: user.id, label: personName(user) },
    },
  );

  return Response.json({ message: "Konto erfolgreich aktiviert." });
}

// GET to validate token (check if valid before showing form)
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");

  if (!token) {
    return Response.json({ valid: false, error: "Kein Token angegeben" }, { status: 400 });
  }

  const [inviteToken] = await db
    .select({
      id: passwordResetTokens.id,
      userId: passwordResetTokens.userId,
      expiresAt: passwordResetTokens.expiresAt,
      usedAt: passwordResetTokens.usedAt,
    })
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.token, hashToken(token)))
    .limit(1);

  if (!inviteToken) {
    return Response.json({ valid: false, error: "Ungültiger Link" });
  }

  if (inviteToken.usedAt) {
    return Response.json({ valid: false, error: "Dieser Link wurde bereits verwendet" });
  }

  if (new Date() > inviteToken.expiresAt) {
    return Response.json({ valid: false, error: "Dieser Link ist abgelaufen" });
  }

  // Get user name
  const [user] = await db
    .select({ firstName: users.firstName, lastName: users.lastName })
    .from(users)
    .where(eq(users.id, inviteToken.userId))
    .limit(1);

  return Response.json({
    valid: true,
    firstName: user?.firstName || "",
    lastName: user?.lastName || "",
  });
}
