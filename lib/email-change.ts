/**
 * Changing the address a staff account signs in with.
 *
 *  1. The person asks for a new address and proves it is them with the
 *     current password (app/api/platform/settings).
 *  2. A link goes to the NEW address. Only opening it and pressing the button
 *     there changes the login; until then the old address stays.
 *  3. The OLD address gets a notice with a link "that was not me". It
 *     discards the change, also after it took effect (for seven days), ends
 *     every session, locks the password and mails a link for a new one.
 *
 * An address that already belongs to another account is treated like any
 * other on the outside: the person who asked gets the same answer and sees
 * the same waiting state. No link is sent, so it can never take effect; the
 * owner of that address is told instead.
 */
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailChangeRequests, users } from "@/lib/db/schema";
import { burnUserTokens, isUniqueViolation, sendResetToUser } from "@/lib/account";
import { revokeAccountTokens } from "@/lib/permissions/team";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import {
  sendEmailChangeConfirmEmail,
  sendEmailChangeNoticeEmail,
  sendEmailChangeTakenEmail,
} from "@/lib/email/account-mails";

/** The link to the new address. */
export const EMAIL_CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;
/** The link to the old address, counted from the request. */
export const EMAIL_OBJECTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Account = { id: string; email: string; firstName: string };

export type PendingEmailChange = { newEmail: string; requestedAt: Date; expiresAt: Date };

/** The change that is waiting for its confirmation, if any. */
export async function pendingEmailChange(
  userId: string,
  now: Date = new Date(),
): Promise<PendingEmailChange | null> {
  const [row] = await db
    .select({
      newEmail: emailChangeRequests.newEmail,
      requestedAt: emailChangeRequests.createdAt,
      expiresAt: emailChangeRequests.expiresAt,
    })
    .from(emailChangeRequests)
    .where(
      and(
        eq(emailChangeRequests.userId, userId),
        eq(emailChangeRequests.status, "pending"),
        gt(emailChangeRequests.expiresAt, now),
      ),
    )
    .limit(1);
  return row ?? null;
}

function linkTo(token: string): string {
  return `${appBaseUrl()}/invite/email?token=${encodeURIComponent(token)}`;
}

/**
 * Start a change. Replaces a change that is still waiting. Resolves to
 * whether the mails went out (for a taken address: the notice to its owner).
 */
export async function requestEmailChange(
  account: Account,
  newEmail: string,
  now: Date = new Date(),
): Promise<{ pending: PendingEmailChange; mailed: boolean }> {
  const confirmToken = generateSecureToken(32);
  const objectionToken = generateSecureToken(32);
  const expiresAt = new Date(now.getTime() + EMAIL_CONFIRM_TTL_MS);

  await db.transaction(async (tx) => {
    await tx
      .update(emailChangeRequests)
      .set({ status: "cancelled", resolvedAt: now })
      .where(and(eq(emailChangeRequests.userId, account.id), eq(emailChangeRequests.status, "pending")));
    await tx.insert(emailChangeRequests).values({
      userId: account.id,
      oldEmail: account.email,
      newEmail,
      confirmToken: hashToken(confirmToken),
      objectionToken: hashToken(objectionToken),
      expiresAt,
      objectionExpiresAt: new Date(now.getTime() + EMAIL_OBJECTION_TTL_MS),
    });
  });

  const [taken] = await db
    .select({ id: users.id, firstName: users.firstName })
    .from(users)
    .where(and(eq(users.email, newEmail), ne(users.id, account.id)))
    .limit(1);

  let mailed = false;
  try {
    if (taken) {
      mailed = await sendEmailChangeTakenEmail({
        email: newEmail,
        firstName: taken.firstName,
        loginUrl: `${appBaseUrl()}/login`,
      });
    } else {
      mailed = await sendEmailChangeConfirmEmail({
        firstName: account.firstName,
        newEmail,
        confirmUrl: linkTo(confirmToken),
      });
    }
    // The old address learns about every attempt, whatever the new one is.
    await sendEmailChangeNoticeEmail({
      oldEmail: account.email,
      firstName: account.firstName,
      newEmail,
      objectUrl: linkTo(objectionToken),
    });
  } catch (err) {
    console.error("[account] e-mail change mail failed:", err instanceof Error ? err.message : err);
    mailed = false;
  }

  return { pending: { newEmail, requestedAt: now, expiresAt }, mailed };
}

/** Drop the waiting change (the person changed their mind). */
export async function cancelEmailChange(userId: string, now: Date = new Date()): Promise<boolean> {
  const rows = await db
    .update(emailChangeRequests)
    .set({ status: "cancelled", resolvedAt: now })
    .where(and(eq(emailChangeRequests.userId, userId), eq(emailChangeRequests.status, "pending")))
    .returning({ id: emailChangeRequests.id });
  return rows.length > 0;
}

// ── The links (app/api/auth/email-change) ───────────────────────────

export type EmailLink =
  | { kind: "confirm"; state: "pending" | "expired" | "confirmed" | "cancelled" | "reverted"; request: RequestRow }
  | { kind: "object"; state: "open" | "expired" | "done"; request: RequestRow };

type RequestRow = typeof emailChangeRequests.$inferSelect;

/** What a link from one of the two mails is right now. null: no such link. */
export async function findEmailLink(token: string, now: Date = new Date()): Promise<EmailLink | null> {
  if (token.length < 16 || token.length > 256) return null;
  const hash = hashToken(token);
  const [request] = await db
    .select()
    .from(emailChangeRequests)
    .where(sql`${emailChangeRequests.confirmToken} = ${hash} OR ${emailChangeRequests.objectionToken} = ${hash}`)
    .orderBy(desc(emailChangeRequests.createdAt))
    .limit(1);
  if (!request) return null;

  if (request.confirmToken === hash) {
    if (request.status !== "pending") return { kind: "confirm", state: request.status, request };
    return {
      kind: "confirm",
      state: request.expiresAt.getTime() <= now.getTime() ? "expired" : "pending",
      request,
    };
  }
  // "That was not me": nothing left to stop once it was cancelled or undone.
  if (request.status === "cancelled" || request.status === "reverted") {
    return { kind: "object", state: "done", request };
  }
  return {
    kind: "object",
    state: request.objectionExpiresAt.getTime() <= now.getTime() ? "expired" : "open",
    request,
  };
}

export type ConfirmResult =
  | { ok: true; user: { id: string; email: string; firstName: string; lastName: string; orgId: string | null }; oldEmail: string }
  | { ok: false; reason: "gone" | "taken" };

/** Make the new address the login. Of two requests with one link, one wins. */
export async function confirmEmailChange(request: RequestRow, now: Date = new Date()): Promise<ConfirmResult> {
  try {
    return await db.transaction(async (tx): Promise<ConfirmResult> => {
      const [claimed] = await tx
        .update(emailChangeRequests)
        .set({ status: "confirmed", resolvedAt: now })
        .where(
          and(
            eq(emailChangeRequests.id, request.id),
            eq(emailChangeRequests.status, "pending"),
            gt(emailChangeRequests.expiresAt, now),
          ),
        )
        .returning({ id: emailChangeRequests.id });
      if (!claimed) return { ok: false, reason: "gone" };
      const [user] = await tx
        .update(users)
        .set({ email: request.newEmail, updatedAt: now })
        // Only from the address the change was asked for: a platform admin
        // may have set another one in between.
        .where(and(eq(users.id, request.userId), eq(users.email, request.oldEmail)))
        .returning({
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          orgId: users.orgId,
        });
      if (!user) throw new Stale();
      return { ok: true, user, oldEmail: request.oldEmail };
    });
  } catch (err) {
    if (err instanceof Stale) {
      await db
        .update(emailChangeRequests)
        .set({ status: "cancelled", resolvedAt: now })
        .where(and(eq(emailChangeRequests.id, request.id), eq(emailChangeRequests.status, "pending")));
      return { ok: false, reason: "gone" };
    }
    // The address was given to another account after the request.
    if (isUniqueViolation(err)) return { ok: false, reason: "taken" };
    throw err;
  }
}

class Stale extends Error {}

export type ObjectionResult =
  | {
      ok: true;
      /** The login went back to the old address (the change had taken effect). */
      reverted: boolean;
      user: { id: string; email: string; firstName: string; lastName: string; orgId: string | null };
      resetMailed: boolean;
    }
  | { ok: false };

/**
 * "That was not me". Discards the change, puts the old address back when the
 * change had taken effect, and secures the account: whoever asked knew the
 * password, so every session ends, the password is replaced by one nobody
 * knows, and a link for a new password goes to the old address.
 */
export async function objectToEmailChange(request: RequestRow, now: Date = new Date()): Promise<ObjectionResult> {
  const lockedHash = await bcrypt.hash(crypto.randomUUID(), 12);
  const outcome = await db
    .transaction(async (tx) => {
    const [claimed] = await tx
      .update(emailChangeRequests)
      .set({
        status: request.status === "confirmed" ? "reverted" : "cancelled",
        resolvedAt: now,
      })
      .where(
        and(
          eq(emailChangeRequests.id, request.id),
          eq(emailChangeRequests.status, request.status),
          gt(emailChangeRequests.objectionExpiresAt, now),
        ),
      )
      .returning({ id: emailChangeRequests.id });
    if (!claimed) return null;

    // Put the old address back only while the account still has the new one.
    const revert = request.status === "confirmed";
    const [user] = await tx
      .update(users)
      .set({
        ...(revert ? { email: request.oldEmail } : {}),
        passwordHash: lockedHash,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(users.id, request.userId),
          eq(users.email, revert ? request.newEmail : request.oldEmail),
        ),
      )
      .returning({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        orgId: users.orgId,
      });
    if (!user) return null;
    // Any other change still waiting for this account goes too.
    await tx
      .update(emailChangeRequests)
      .set({ status: "cancelled", resolvedAt: now })
      .where(and(eq(emailChangeRequests.userId, request.userId), eq(emailChangeRequests.status, "pending")));
    await revokeAccountTokens(tx, user.id);
    return { user, reverted: revert };
    })
    .catch((err) => {
      // The old address belongs to another account by now: nothing to put back.
      if (isUniqueViolation(err)) return null;
      throw err;
    });
  if (!outcome) return { ok: false };

  await burnUserTokens(outcome.user.id);
  const resetMailed = await sendResetToUser(outcome.user);
  return { ok: true, ...outcome, resetMailed };
}
