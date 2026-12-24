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
 * The link to the old address ALWAYS wins while it is valid (V2M-A2). Whoever
 * started the change knew the password, so they can also start a second one,
 * confirm it, cancel it or change the address again; none of that may take
 * the way back from the person the account belonged to. So the link:
 *
 *  - puts the address of its own request back, whatever the account's
 *    address is by now, and ends every later change of the account
 *    (waiting, cancelled or confirmed) so that none of their links works;
 *  - works on a request that was cancelled, too: the person who cancelled it
 *    still knows the password;
 *  - is used up only by being used (status "reverted"), or after seven days.
 *
 * Two things keep the way back open: while one change waits for its
 * confirmation a second one is refused, and the address a change moved away
 * from is kept free for seven days (`addressHeldForUndo`): nobody else can
 * sign up with it or move to it in that time.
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
 * Is `email` kept free because an account moved away from it less than seven
 * days ago? The link "that was not me" puts the address back, so until it
 * runs out nobody else may take the address: not by signing up, not by
 * moving to it. Resolves to the first name on the account it is kept for
 * (for the mail to the address), or null.
 */
export async function addressHeldForUndo(
  email: string,
  exceptUserId: string | null = null,
  now: Date = new Date(),
): Promise<{ userId: string; firstName: string } | null> {
  const [row] = await db
    .select({ userId: users.id, firstName: users.firstName })
    .from(emailChangeRequests)
    .innerJoin(users, eq(users.id, emailChangeRequests.userId))
    .where(
      and(
        eq(emailChangeRequests.oldEmail, email),
        eq(emailChangeRequests.status, "confirmed"),
        gt(emailChangeRequests.objectionExpiresAt, now),
        ne(users.email, email),
        exceptUserId ? ne(emailChangeRequests.userId, exceptUserId) : undefined,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * What platform staff read when they try to give a held address to a new
 * account. Only for people who may see every account; everybody else gets an
 * answer that does not tell.
 */
export const ADDRESS_HELD_MESSAGE =
  "Diese Adresse gehörte bis vor Kurzem zu einem Konto, dessen Anmelde-Adresse geändert wurde. Sie bleibt sieben Tage lang frei, damit die Änderung zurückgenommen werden kann. Bitte verwenden Sie die neue Adresse des Kontos oder eine andere.";

/** Who asked for the change when it was not the account's own person. */
export type EmailChangeRequester = { name: string };

export type EmailChangeStart =
  | { ok: true; pending: PendingEmailChange; mailed: boolean }
  /** Another change is still waiting for its confirmation. */
  | { ok: false; reason: "pending"; pending: PendingEmailChange };

/** Who the mail to the new address goes to: its owner when it is taken. */
async function ownerOfAddress(
  newEmail: string,
  accountId: string,
  now: Date,
): Promise<{ firstName: string } | null> {
  const [holder] = await db
    .select({ firstName: users.firstName })
    .from(users)
    .where(and(eq(users.email, newEmail), ne(users.id, accountId)))
    .limit(1);
  // An address another account can still go back to counts as taken.
  return holder ?? (await addressHeldForUndo(newEmail, accountId, now));
}

/**
 * Start a change. While another change of the account waits for its
 * confirmation the new one is refused: the person cancels the waiting one
 * first (a change whose link ran out is cleared away here). Resolves to
 * whether the mails went out (for a taken address: the notice to its owner).
 *
 * `requestedBy` is set when somebody else starts the change for the account
 * (an organisation owner or platform staff, app/api/platform/users/[id]);
 * both mails then say who.
 */
export async function requestEmailChange(
  account: Account,
  newEmail: string,
  now: Date = new Date(),
  requestedBy: EmailChangeRequester | null = null,
): Promise<EmailChangeStart> {
  const confirmToken = generateSecureToken(32);
  const objectionToken = generateSecureToken(32);
  const expiresAt = new Date(now.getTime() + EMAIL_CONFIRM_TTL_MS);

  let waiting: PendingEmailChange | null = null;
  try {
    waiting = await db.transaction(async (tx) => {
      const [open] = await tx
        .select({
          newEmail: emailChangeRequests.newEmail,
          requestedAt: emailChangeRequests.createdAt,
          expiresAt: emailChangeRequests.expiresAt,
        })
        .from(emailChangeRequests)
        .where(
          and(
            eq(emailChangeRequests.userId, account.id),
            eq(emailChangeRequests.status, "pending"),
            gt(emailChangeRequests.expiresAt, now),
          ),
        )
        .limit(1);
      if (open) return open;
      // What is left can only be a change whose link ran out.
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
      return null;
    });
  } catch (err) {
    // Two requests at the same moment: only one row per account can wait
    // (email_change_requests_open_idx); the loser finds the winner's here.
    if (!isUniqueViolation(err)) throw err;
    waiting = await pendingEmailChange(account.id, now);
    if (!waiting) throw err;
  }
  if (waiting) return { ok: false, reason: "pending", pending: waiting };

  const taken = await ownerOfAddress(newEmail, account.id, now);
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
        requestedBy: requestedBy?.name ?? null,
      });
    }
    // The old address learns about every attempt, whatever the new one is.
    await sendEmailChangeNoticeEmail({
      oldEmail: account.email,
      firstName: account.firstName,
      newEmail,
      objectUrl: linkTo(objectionToken),
      requestedBy: requestedBy?.name ?? null,
    });
  } catch (err) {
    console.error("[account] e-mail change mail failed:", err instanceof Error ? err.message : err);
    mailed = false;
  }

  return { ok: true, pending: { newEmail, requestedAt: now, expiresAt }, mailed };
}

/**
 * Send the mails of the waiting change again (the first ones could not be
 * sent, or did not arrive). The links of the earlier mails stop working: the
 * tokens are stored as hashes, so new mails need new links. null: nothing
 * is waiting.
 */
export async function resendEmailChangeMails(
  account: Account,
  now: Date = new Date(),
): Promise<{ pending: PendingEmailChange; mailed: boolean } | null> {
  const confirmToken = generateSecureToken(32);
  const objectionToken = generateSecureToken(32);
  const [row] = await db
    .update(emailChangeRequests)
    .set({ confirmToken: hashToken(confirmToken), objectionToken: hashToken(objectionToken) })
    .where(
      and(
        eq(emailChangeRequests.userId, account.id),
        eq(emailChangeRequests.status, "pending"),
        gt(emailChangeRequests.expiresAt, now),
        eq(emailChangeRequests.oldEmail, account.email),
      ),
    )
    .returning({
      newEmail: emailChangeRequests.newEmail,
      requestedAt: emailChangeRequests.createdAt,
      expiresAt: emailChangeRequests.expiresAt,
    });
  if (!row) return null;

  const taken = await ownerOfAddress(row.newEmail, account.id, now);
  let mailed = false;
  try {
    // The owner of a taken address was told with the first request; the
    // answer stays the same as for a free one.
    mailed = taken
      ? true
      : await sendEmailChangeConfirmEmail({
          firstName: account.firstName,
          newEmail: row.newEmail,
          confirmUrl: linkTo(confirmToken),
          requestedBy: null,
        });
    await sendEmailChangeNoticeEmail({
      oldEmail: account.email,
      firstName: account.firstName,
      newEmail: row.newEmail,
      objectUrl: linkTo(objectionToken),
      requestedBy: null,
    });
  } catch (err) {
    console.error("[account] e-mail change mail failed:", err instanceof Error ? err.message : err);
    mailed = false;
  }
  return { pending: row, mailed };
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
  | {
      kind: "object";
      state: "open" | "expired" | "done";
      request: RequestRow;
      /** The account signs in with another address than the one the notice went to. */
      changed: boolean;
      /** The address was changed again after this request. */
      changedAgain: boolean;
    };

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
  // "That was not me". Used up only by being used: a request that was
  // cancelled or confirmed can still be objected to, because whoever did
  // that knew the password.
  if (request.status === "reverted") {
    return { kind: "object", state: "done", request, changed: false, changedAgain: false };
  }
  const [account] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, request.userId))
    .limit(1);
  const changed = !!account && account.email !== request.oldEmail;
  return {
    kind: "object",
    state: request.objectionExpiresAt.getTime() <= now.getTime() ? "expired" : "open",
    request,
    changed,
    changedAgain: changed && account.email !== request.newEmail,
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
      /** The login went back to the old address (a change had taken effect). */
      reverted: boolean;
      user: SecuredUser;
      resetMailed: boolean;
    }
  /**
   * "gone": the link was used already or ran out. "address_taken": the old
   * address belongs to another account by now, so it cannot be put back; the
   * account is locked all the same (sessions ended, password replaced).
   */
  | { ok: false; reason: "gone" }
  | { ok: false; reason: "address_taken"; user: SecuredUser };

type SecuredUser = { id: string; email: string; firstName: string; lastName: string; orgId: string | null };

const securedColumns = {
  id: users.id,
  email: users.email,
  firstName: users.firstName,
  lastName: users.lastName,
  orgId: users.orgId,
} as const;

/**
 * "That was not me". The link sent to the address the account had BEFORE a
 * change always wins while it is valid:
 *
 *  - that address is the login again, whatever the account's address is by
 *    now (the change of this request, or any change made after it);
 *  - every later request of the account ends, whether it waits, was
 *    cancelled or took effect, and so do their links, including the "that
 *    was not me" links that went to the addresses in between;
 *  - whoever asked knew the password, so every session ends, the password is
 *    replaced by one nobody knows, and a link for a new password goes to the
 *    address that was put back.
 *
 * Earlier requests of the account are left alone: their old addresses keep
 * their own way back.
 */
export async function objectToEmailChange(request: RequestRow, now: Date = new Date()): Promise<ObjectionResult> {
  const lockedHash = await bcrypt.hash(crypto.randomUUID(), 12);

  const run = (restore: boolean) =>
    db.transaction(async (tx): Promise<{ user: SecuredUser; reverted: boolean } | null> => {
      // One objection at a time per account: a second link of the same
      // account waits here and then sees what the first one did.
      const [account] = await tx
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.id, request.userId))
        .for("update");
      if (!account) return null;
      const [claimed] = await tx
        .update(emailChangeRequests)
        .set({ status: "reverted", resolvedAt: now })
        .where(
          and(
            eq(emailChangeRequests.id, request.id),
            ne(emailChangeRequests.status, "reverted"),
            gt(emailChangeRequests.objectionExpiresAt, now),
          ),
        )
        .returning({ id: emailChangeRequests.id });
      if (!claimed) return null;

      // Everything that was asked for after this request ends with it.
      await tx
        .update(emailChangeRequests)
        .set({ status: "reverted", resolvedAt: now })
        .where(
          and(
            eq(emailChangeRequests.userId, request.userId),
            ne(emailChangeRequests.id, request.id),
            ne(emailChangeRequests.status, "reverted"),
            gt(emailChangeRequests.createdAt, request.createdAt),
          ),
        );
      // A change that still waits (asked for earlier, never confirmed) does
      // not survive either.
      await tx
        .update(emailChangeRequests)
        .set({ status: "cancelled", resolvedAt: now })
        .where(and(eq(emailChangeRequests.userId, request.userId), eq(emailChangeRequests.status, "pending")));

      const revert = restore && account.email !== request.oldEmail;
      const [user] = await tx
        .update(users)
        .set({
          ...(revert ? { email: request.oldEmail } : {}),
          passwordHash: lockedHash,
          hasPassword: false,
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(users.id, request.userId))
        .returning(securedColumns);
      if (!user) return null;
      await revokeAccountTokens(tx, user.id);
      return { user, reverted: revert };
    });

  let outcome: { user: SecuredUser; reverted: boolean } | null;
  let addressTaken = false;
  try {
    outcome = await run(true);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // The old address belongs to another account by now (it should not: see
    // addressHeldForUndo). It cannot be put back, but the account is locked
    // like in every other case.
    addressTaken = true;
    outcome = await run(false);
  }
  if (!outcome) return { ok: false, reason: "gone" };

  await burnUserTokens(outcome.user.id);
  if (addressTaken) return { ok: false, reason: "address_taken", user: outcome.user };
  const resetMailed = await sendResetToUser(outcome.user);
  return { ok: true, ...outcome, resetMailed };
}
