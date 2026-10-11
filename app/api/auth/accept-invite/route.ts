import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { hashToken } from "@/lib/security";
import { setAccountPassword } from "@/lib/account";
import { issueLoginTicket, markEmailVerified } from "@/lib/sign-in-links";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

const acceptSchema = z.object({
  token: z.string().min(16).max(256),
  password: z
    .string()
    .min(8, "Passwort muss mindestens 8 Zeichen lang sein")
    .max(200, "Passwort darf höchstens 200 Zeichen lang sein"),
});

/**
 * What an activation link is, for the page that shows it (app/invite):
 *
 *  - "active":   the link was used; the account has a password. Log in.
 *  - "replaced": a newer invitation was sent since; use that mail.
 *  - "expired":  nobody used it in time. "Passwort vergessen" sends a link
 *                that sets a password just as well.
 *  - "invalid":  not an activation link at all. This is also the answer for
 *                a password-reset link: each kind of link only works on its
 *                own page, and this check tells a reset link nothing.
 *  - "missing":  the address carried no token.
 */
type LinkState = "active" | "replaced" | "expired" | "invalid" | "missing";

const MESSAGES: Record<LinkState, string> = {
  active: "Ihr Konto ist bereits aktiv. Bitte melden Sie sich an.",
  replaced:
    "Dieser Link wurde durch eine neuere Einladung ersetzt. Bitte verwenden Sie den Link aus der neuesten E-Mail.",
  expired: "Dieser Einladungslink ist abgelaufen.",
  invalid: "Dieser Einladungslink ist ungültig.",
  missing: "Dieser Einladungslink ist unvollständig.",
};

type InviteToken = { id: string; userId: string };

/** Looks an activation link up. Only tokens issued as invitations count. */
async function inviteLink(
  token: string,
): Promise<{ state: "valid"; invite: InviteToken } | { state: Exclude<LinkState, "missing"> }> {
  if (token.length < 16 || token.length > 256) return { state: "invalid" };

  const [row] = await db
    .select({
      id: passwordResetTokens.id,
      userId: passwordResetTokens.userId,
      expiresAt: passwordResetTokens.expiresAt,
      usedAt: passwordResetTokens.usedAt,
    })
    .from(passwordResetTokens)
    .where(
      and(eq(passwordResetTokens.token, hashToken(token)), eq(passwordResetTokens.purpose, "invite")),
    )
    .limit(1);

  if (!row) return { state: "invalid" };

  if (row.usedAt) {
    // "Used" is also how a link ends when a newer invitation replaces it.
    // While an unused invitation exists the account is not active yet.
    const [pending] = await db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, row.userId),
          eq(passwordResetTokens.purpose, "invite"),
          isNull(passwordResetTokens.usedAt),
        ),
      )
      .limit(1);
    return { state: pending ? "replaced" : "active" };
  }

  if (row.expiresAt.getTime() <= Date.now()) return { state: "expired" };

  return { state: "valid", invite: { id: row.id, userId: row.userId } };
}

const refused = (state: LinkState, status = 400) =>
  Response.json({ valid: false, state, error: MESSAGES[state] }, { status });

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Ungültige Eingabe" }, { status: 400 });
  }

  const parsed = acceptSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Eingabe", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { token, password } = parsed.data;

  const link = await inviteLink(token);
  if (link.state !== "valid") return refused(link.state);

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
    .where(eq(users.id, link.invite.userId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "Benutzer nicht gefunden" }, { status: 404 });
  }

  // Hash new password and update user
  const passwordHash = await bcrypt.hash(password, 12);

  // Claim the link in one statement: of two requests with the same link only
  // one sets a password. The other finds the account active.
  const [claimed] = await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.id, link.invite.id), isNull(passwordResetTokens.usedAt)))
    .returning({ id: passwordResetTokens.id });
  if (!claimed) return refused("active");

  // Stores the hash, burns every other outstanding invite/reset link, and
  // ends every session that was signed in with the old password.
  await setAccountPassword(user.id, passwordHash);
  // The link came to the mailbox.
  await markEmailVerified(user.id);

  await recordEvent(
    { user },
    {
      action: "auth.invite_accepted",
      restaurantId: null,
      organisationId: user.orgId,
      entity: { type: "user", id: user.id, label: personName(user) },
    },
  );

  // The page signs in with it, so nobody types the new password twice. The
  // address is for the login form, should that sign-in fail (M-038): the
  // caller holds the link from that mailbox and just set the password.
  const ticket = await issueLoginTicket(user.id);
  return Response.json({ message: "Konto erfolgreich aktiviert.", ticket, email: user.email });
}

/**
 * GET to check a link before the form is shown. A good activation link
 * answers with the first name for the greeting and nothing else about the
 * account; every other link answers with its state (see LinkState).
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");

  if (!token) return refused("missing");

  const link = await inviteLink(token);
  if (link.state !== "valid") return refused(link.state, 200);

  const [user] = await db
    .select({ firstName: users.firstName })
    .from(users)
    .where(eq(users.id, link.invite.userId))
    .limit(1);

  return Response.json({
    valid: true,
    firstName: user?.firstName || "",
  });
}
