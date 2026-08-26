import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { sendInviteToUser } from "@/lib/account";

/**
 * POST /api/auth/resend-invite
 * Logged-in user re-requests their own activation link (banner button).
 * Only pending *invite* links are replaced; reset links are untouched.
 */
export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  }

  const [user] = await db
    .select({ id: users.id, firstName: users.firstName, email: users.email })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (!user) {
    return Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 });
  }

  const sent = await sendInviteToUser(user);
  if (!sent) {
    return Response.json(
      { error: "E-Mail konnte nicht gesendet werden" },
      { status: 502 }
    );
  }

  return Response.json({ ok: true });
}
