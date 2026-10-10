import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { userRestaurants, users } from "@/lib/db/schema";
import { PASSWORD_MIN_LENGTH, isUniqueViolation } from "@/lib/account";
import { addressHeldForUndo } from "@/lib/email-change";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { recordEvent, change } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { authorize } from "@/lib/permissions/authorize";
import { clientIp } from "@/lib/security";
import { issueLoginTicket } from "@/lib/sign-in-links";
import {
  answerInvitation,
  findInvitationByToken,
  invitationRoleLabel,
  invitationState,
  type InvitationByToken,
} from "@/lib/team-invitations";

/**
 * The invited person's side of a team invitation (page: app/invite/team).
 * The token in the link is the credential: whoever holds it has the mail.
 *
 *   GET  ?token=…                      what the link is and what to do with it
 *   POST { token, action: "decline" }   say no; needs nothing but the link
 *   POST { token, action: "accept", password? }
 *        without an account: `password` creates the account and the
 *        membership; with an account: the person must be signed in as it.
 *
 * States: "pending", "expired", "accepted", "declined", "withdrawn",
 * "invalid" (no such link), "missing" (no token in the address).
 */

const MESSAGES: Record<string, string> = {
  expired: "Diese Einladung ist abgelaufen.",
  accepted: "Diese Einladung wurde bereits angenommen.",
  declined: "Diese Einladung wurde abgelehnt.",
  withdrawn: "Diese Einladung wurde zurückgezogen.",
  invalid: "Dieser Einladungslink ist ungültig.",
  missing: "Dieser Einladungslink ist unvollständig.",
};

function closed(state: string, restaurantName: string | null, status = 200): Response {
  return Response.json(
    {
      state,
      error: MESSAGES[state] ?? MESSAGES.invalid,
      code: `INVITATION_${state.toUpperCase()}`,
      ...(restaurantName ? { restaurantName } : {}),
    },
    { status },
  );
}

/** The account that is signed in in this browser, if any. */
async function signedIn(): Promise<{ id: string; email: string } | null> {
  const ctx = await authorize("self");
  return ctx instanceof Response ? null : { id: ctx.user.id, email: ctx.user.email };
}

async function accountOf(email: string) {
  const [row] = await db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  return row ?? null;
}

function inviterName(invitation: InvitationByToken): string | null {
  const name = `${invitation.inviterFirstName ?? ""} ${invitation.inviterLastName ?? ""}`.trim();
  return name || null;
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return closed("missing", null);

  const invitation = await findInvitationByToken(token);
  if (!invitation) return closed("invalid", null);

  const state = invitationState(invitation);
  if (state !== "pending") return closed(state, invitation.restaurantName);

  const [account, session] = await Promise.all([accountOf(invitation.email), signedIn()]);
  return Response.json({
    state,
    restaurantName: invitation.restaurantName,
    roleLabel: invitationRoleLabel(invitation),
    inviterName: inviterName(invitation),
    firstName: invitation.firstName,
    email: invitation.email,
    expiresAt: invitation.expiresAt,
    // The holder of the link owns the mailbox, so this tells them nothing
    // about anybody else.
    hasAccount: !!account,
    signedInAs: session ? { email: session.email, matches: !!account && account.id === session.id } : null,
  });
}

const bodySchema = z.object({
  token: z.string().min(16).max(256),
  action: z.enum(["accept", "decline"]),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, "Das Passwort muss mindestens 8 Zeichen lang sein.")
    .max(200, "Das Passwort darf höchstens 200 Zeichen lang sein.")
    .optional(),
});

export async function POST(request: Request) {
  const limit = await rateLimitDb(`team-invitation:ip:${clientIp(request)}`, 30, 15 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429 },
    );
  }

  const raw: unknown = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    const password = parsed.error.issues.find((i) => i.path[0] === "password");
    return Response.json(
      {
        error: password?.message ?? "Die Anfrage konnte nicht gelesen werden.",
        code: password ? "VALIDATION_FAILED" : "INVALID_JSON",
        ...(password ? { errors: { password: password.message } } : {}),
      },
      { status: 400 },
    );
  }
  const { token, action, password } = parsed.data;

  const invitation = await findInvitationByToken(token);
  if (!invitation) return closed("invalid", null, 404);
  const state = invitationState(invitation);
  if (state !== "pending") return closed(state, invitation.restaurantName, 409);

  const account = await accountOf(invitation.email);
  const invitee = { firstName: invitation.firstName, lastName: invitation.lastName };
  const label = personName(account ?? { id: "", ...invitee });
  const roleName = invitationRoleLabel(invitation);
  const scope = { restaurantId: invitation.restaurantId, organisationId: invitation.organisationId };

  if (action === "decline") {
    const done = await db.transaction(async (tx) => {
      if (!(await answerInvitation(tx, invitation.id, "declined", null))) return false;
      await recordEvent(
        // No account acted here, only the holder of the link. The entry is
        // the same whether or not the address has an account, and carries
        // the name the inviter typed: the restaurant learns that its
        // invitation was declined and nothing about an account (V2M-A1).
        { guest: { ...invitee } },
        {
          action: "team.invitation.declined",
          ...scope,
          entity: { type: "invitation", id: invitation.id, label: `${invitee.firstName} ${invitee.lastName}`.trim() },
        },
        tx,
      );
      return true;
    });
    if (!done) return closed("accepted", invitation.restaurantName, 409);
    return Response.json({ state: "declined", restaurantName: invitation.restaurantName });
  }

  // ── Accept ────────────────────────────────────────────────────────
  if (account) {
    // An existing account joins only by its owner's own, signed-in decision.
    const session = await signedIn();
    if (!session) {
      return Response.json(
        {
          error: "Bitte melden Sie sich an, um die Einladung anzunehmen.",
          code: "LOGIN_REQUIRED",
        },
        { status: 401 },
      );
    }
    if (session.id !== account.id) {
      return Response.json(
        {
          error:
            "Diese Einladung gilt für eine andere E-Mail-Adresse. Bitte melden Sie sich mit dem Konto an, an dessen Adresse die Einladung ging.",
          code: "WRONG_ACCOUNT",
        },
        { status: 403 },
      );
    }

    const done = await db.transaction(async (tx) => {
      if (!(await answerInvitation(tx, invitation.id, "accepted", account.id))) return false;
      const [added] = await tx
        .insert(userRestaurants)
        .values({
          userId: account.id,
          restaurantId: invitation.restaurantId,
          role: invitation.role as (typeof userRestaurants.$inferInsert)["role"],
          customRoleId: invitation.customRoleId,
        })
        .onConflictDoNothing()
        .returning({ userId: userRestaurants.userId });
      await recordEvent(
        { user: account, via: "invitation" },
        {
          action: "team.invitation.accepted",
          ...scope,
          entity: { type: "user", id: account.id, label },
          // Nothing changed when the person was added some other way meanwhile.
          changes: added ? change("role", null, roleName) : undefined,
          reauthorize: { userId: account.id },
        },
        tx,
      );
      return true;
    });
    if (!done) return closed("accepted", invitation.restaurantName, 409);
    return Response.json({
      state: "accepted",
      created: false,
      restaurantId: invitation.restaurantId,
      restaurantName: invitation.restaurantName,
    });
  }

  // No account yet: the password creates it together with the membership.
  if (!password) {
    return Response.json(
      {
        error: "Bitte legen Sie ein Passwort fest.",
        code: "VALIDATION_FAILED",
        errors: { password: "Bitte legen Sie ein Passwort fest." },
      },
      { status: 400 },
    );
  }
  // The address belonged to an account until a few days ago and is kept for
  // it: the link "that was not me" in the notice to this mailbox puts it
  // back, and could not if a new account took the address now (FA-2). Only
  // the holder of the invitation link reads this, and that mailbox got the
  // notice. The invitation stays open.
  if (await addressHeldForUndo(invitation.email)) {
    return Response.json(
      {
        error:
          "Mit dieser E-Mail-Adresse lässt sich im Moment kein Konto anlegen. Sie gehörte bis vor Kurzem zu einem Konto, dessen Anmelde-Adresse geändert wurde, und bleibt sieben Tage lang für dieses Konto frei. Waren Sie das nicht, nutzen Sie bitte den Link „Das war ich nicht“ aus unserer E-Mail an diese Adresse. Haben Sie die Adresse selbst geändert, bitten Sie das Restaurant um eine Einladung an Ihre neue Adresse.",
        code: "ADDRESS_HELD",
      },
      { status: 409 },
    );
  }
  const passwordHash = await bcrypt.hash(password, 12);

  let createdId: string;
  try {
    const done = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          firstName: invitation.firstName,
          lastName: invitation.lastName,
          email: invitation.email,
          passwordHash,
          // The invitation link came to this mailbox.
          emailVerifiedAt: new Date(),
          // The account role only matters above the restaurant. It mirrors
          // the first membership so older screens show something sensible.
          role: invitation.role as (typeof users.$inferInsert)["role"],
          orgId: invitation.organisationId,
        })
        .returning({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email });
      if (!(await answerInvitation(tx, invitation.id, "accepted", user.id))) {
        // Answered in the same moment by another request: no account either.
        throw new InvitationGone();
      }
      await tx.insert(userRestaurants).values({
        userId: user.id,
        restaurantId: invitation.restaurantId,
        role: invitation.role as (typeof userRestaurants.$inferInsert)["role"],
        customRoleId: invitation.customRoleId,
      });
      await recordEvent(
        { user, via: "invitation" },
        {
          action: "team.invitation.accepted",
          ...scope,
          entity: { type: "user", id: user.id, label: personName(user) },
          changes: change("role", null, roleName),
          meta: { accountCreated: true },
        },
        tx,
      );
      return user.id;
    });
    if (!done) return closed("accepted", invitation.restaurantName, 409);
    createdId = done;
  } catch (err) {
    if (err instanceof InvitationGone) return closed("accepted", invitation.restaurantName, 409);
    // Somebody created an account for the address in the same moment.
    if (isUniqueViolation(err)) {
      return Response.json(
        {
          error: "Zu dieser Adresse gibt es inzwischen ein Konto. Bitte melden Sie sich an und nehmen Sie die Einladung dann an.",
          code: "LOGIN_REQUIRED",
        },
        { status: 409 },
      );
    }
    throw err;
  }

  return Response.json({
    state: "accepted",
    created: true,
    restaurantId: invitation.restaurantId,
    restaurantName: invitation.restaurantName,
    // The page signs in with it, so the new member lands in the restaurant
    // instead of on the login form.
    ticket: await issueLoginTicket(createdId),
  });
}

class InvitationGone extends Error {}
