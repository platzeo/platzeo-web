import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { passwordResetTokens, users } from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { sendUserInviteEmail } from "@/lib/email";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  }

  const userId = session.user.id;

  // Invalidate all existing active tokens so they no longer show the banner
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));

  // Issue a fresh 72-hour invite token. Store only the hash; the raw
  // value is handed to the user via email.
  const token = generateSecureToken(32);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
  await db.insert(passwordResetTokens).values({
    userId,
    token: hashToken(token),
    expiresAt,
  });

  const [user] = await db
    .select({ firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (user) {
    sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl: `${appBaseUrl()}/invite?token=${encodeURIComponent(token)}`,
    }).catch((err) => console.error("[resend-invite] Email failed:", err));
  }

  return Response.json({ ok: true });
}
