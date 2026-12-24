import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import {
  guestAccounts,
  guestSessions,
  guestAuthTokens,
  guests,
  loyaltyCards,
} from "@/lib/db/schema";
import { hashToken, safeEqual } from "@/lib/security";
import { endWaitingLinks, queueAccountMail } from "@/lib/events/mail/guest-queue";
import { COOKIE_DOMAIN, COOKIE_SECURE } from "@/lib/cookie-scope";

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export const GUEST_SESSION_COOKIE = "platzeo_guest_session";

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const AUTH_TOKEN_LIFETIME_MS = 15 * 60 * 1000; // 15 minutes
// A reset link is not used on the spot like a login link: the guest reads
// the mail, thinks of a password, maybe changes device. Same as for staff.
const RESET_TOKEN_LIFETIME_MS = 60 * 60 * 1000; // 1 hour


export interface GuestSessionUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

export function guestCookieOptions(maxAgeSeconds?: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: COOKIE_SECURE,
    domain: COOKIE_DOMAIN,
    ...(maxAgeSeconds !== undefined ? { maxAge: maxAgeSeconds } : {}),
  };
}

function generateSessionToken(): string {
  // 48 bytes -> 64 base64url chars; schema column is 128 so plenty of room.
  return crypto.randomBytes(48).toString("base64url");
}

function generateAuthToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export async function getGuestSession(): Promise<GuestSessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_SESSION_COOKIE)?.value;
  if (!token) return null;

  const now = new Date();
  const [row] = await db
    .select({
      id: guestAccounts.id,
      email: guestAccounts.email,
      firstName: guestAccounts.firstName,
      lastName: guestAccounts.lastName,
    })
    .from(guestSessions)
    .innerJoin(guestAccounts, eq(guestAccounts.id, guestSessions.accountId))
    .where(
      and(
        eq(guestSessions.token, hashToken(token)),
        isNull(guestSessions.revokedAt),
        gt(guestSessions.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
  };
}

export async function requireGuestAuth(): Promise<
  [GuestSessionUser, null] | [null, Response]
> {
  const user = await getGuestSession();
  if (!user) {
    return [
      null,
      Response.json({ error: "unauthorized" }, { status: 401 }),
    ];
  }
  return [user, null];
}

export async function createGuestSession(
  accountId: string,
  userAgent?: string,
): Promise<string> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);

  await db.insert(guestSessions).values({
    accountId,
    token: hashToken(token),
    expiresAt,
    userAgent: userAgent ? userAgent.slice(0, 255) : null,
  });

  // Best-effort: update lastLoginAt without blocking on failure.
  await db
    .update(guestAccounts)
    .set({ lastLoginAt: new Date() })
    .where(eq(guestAccounts.id, accountId));

  return token;
}

export async function destroyGuestSession(token: string): Promise<void> {
  if (!token) return;
  await db
    .update(guestSessions)
    .set({ revokedAt: new Date() })
    .where(eq(guestSessions.token, hashToken(token)));
}

/**
 * Store a new password for a guest account and end everything that was
 * signed in or still open under the old state: every session of the account
 * (on every device) and every unused login, verification and reset link, also
 * one that was asked for and is not mailed yet. The owner of the address is
 * told by mail, whoever made the change. The caller signs the guest in again
 * where it was made.
 */
export async function setGuestPassword(
  accountId: string,
  passwordHash: string,
  options: { byResetLink?: boolean } = {},
): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(guestAccounts)
      .set({ passwordHash, updatedAt: now })
      .where(eq(guestAccounts.id, accountId));
    await tx
      .update(guestSessions)
      .set({ revokedAt: now })
      .where(and(eq(guestSessions.accountId, accountId), isNull(guestSessions.revokedAt)));
    // The waiting mails first: one that is being built may still make a token.
    await endWaitingLinks(tx, accountId, now);
    await tx
      .update(guestAuthTokens)
      .set({ usedAt: now })
      .where(and(eq(guestAuthTokens.accountId, accountId), isNull(guestAuthTokens.usedAt)));
    await queueAccountMail(tx, "account.password_changed", accountId, options.byResetLink ? { byResetLink: true } : {});
  });
}

export async function findOrCreateGuestAccount(params: {
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
}, conn: DbOrTx = db): Promise<{ id: string; created: boolean }> {
  const email = params.email.trim().toLowerCase();

  const [existing] = await conn
    .select({ id: guestAccounts.id })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (existing) {
    return { id: existing.id, created: false };
  }

  const [row] = await conn
    .insert(guestAccounts)
    .values({
      email,
      firstName: params.firstName.trim(),
      lastName: params.lastName.trim(),
      phone: params.phone?.trim() ?? "",
    })
    .returning({ id: guestAccounts.id });

  return { id: row.id, created: true };
}

export async function issueMagicLinkToken(
  accountId: string,
  purpose: "magic" | "verify" | "reset",
  conn: DbOrTx = db,
): Promise<string> {
  const token = generateAuthToken();
  const expiresAt = new Date(
    Date.now() + (purpose === "reset" ? RESET_TOKEN_LIFETIME_MS : AUTH_TOKEN_LIFETIME_MS),
  );

  await conn.insert(guestAuthTokens).values({
    accountId,
    token: hashToken(token),
    purpose,
    expiresAt,
  });

  return token;
}

export async function consumeAuthToken(
  token: string,
  purpose: "magic" | "verify" | "reset",
  options: { signupProof?: string | null } = {},
): Promise<string | null> {
  return (await consumeAuthTokenFor(token, purpose, options))?.accountId ?? null;
}

/**
 * consumeAuthToken, and whether the link dropped the password chosen before
 * the address was proven (see markEmailProven), so the page it opens can say
 * so and show how to set one (S2LO-2).
 */
export async function consumeAuthTokenFor(
  token: string,
  purpose: "magic" | "verify" | "reset",
  options: { signupProof?: string | null } = {},
): Promise<{ accountId: string; passwordDropped: boolean } | null> {
  if (!token) return null;
  const now = new Date();

  // One statement claims the token: of two requests with the same link only
  // one gets a row back, so a link can never start two sessions.
  const [row] = await db
    .update(guestAuthTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(guestAuthTokens.token, hashToken(token)),
        eq(guestAuthTokens.purpose, purpose),
        isNull(guestAuthTokens.usedAt),
        gt(guestAuthTokens.expiresAt, now),
      ),
    )
    .returning({ accountId: guestAuthTokens.accountId });

  if (!row) return null;

  const passwordDropped = await markEmailProven(row.accountId, purpose, now, options.signupProof ?? null);
  return { accountId: row.accountId, passwordDropped };
}

/**
 * What a reset link would do, without using it up. For the page behind the
 * link: it says at once that a link is dead instead of showing a form
 * first, and it words the form as setting a password when the account has
 * none yet ("first") instead of as changing one ("change").
 */
export async function resetLinkState(token: string): Promise<"dead" | "first" | "change"> {
  if (!token) return "dead";
  const [row] = await db
    .select({ passwordHash: guestAccounts.passwordHash })
    .from(guestAuthTokens)
    .innerJoin(guestAccounts, eq(guestAccounts.id, guestAuthTokens.accountId))
    .where(
      and(
        eq(guestAuthTokens.token, hashToken(token)),
        eq(guestAuthTokens.purpose, "reset"),
        isNull(guestAuthTokens.usedAt),
        gt(guestAuthTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!row) return "dead";
  return row.passwordHash === null ? "first" : "change";
}

/**
 * Whoever opened a link that was mailed to the account's address controls
 * that address. Called for every consumed link.
 *
 * - The address counts as verified from now on.
 * - A password that was set before the address was ever proven is only kept
 *   when the link is the one from the sign-up ("verify") and it is opened in
 *   the browser that chose the password (`signupProof`, see
 *   `guestSignupProof`). Otherwise somebody else may have registered the
 *   address with a password of their own and waited for the owner to open a
 *   link; that password is dropped and the owner sets one through the reset.
 * - Guest rows and loyalty cards issued to the same address are attached to
 *   the account. Rows that appear later are attached when a card is issued
 *   and wherever the account's data is read (claimGuestRecords in
 *   app/api/my/_lib/link-records.ts).
 *
 * Returns true when it dropped a password.
 */
async function markEmailProven(
  accountId: string,
  purpose: "magic" | "verify" | "reset",
  now: Date,
  signupProof: string | null,
): Promise<boolean> {
  const [account] = await db
    .select({
      email: guestAccounts.email,
      emailVerifiedAt: guestAccounts.emailVerifiedAt,
      passwordHash: guestAccounts.passwordHash,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, accountId))
    .limit(1);
  if (!account) return false;

  let dropped = false;
  if (!account.emailVerifiedAt) {
    const provenHere =
      purpose === "verify" &&
      account.passwordHash !== null &&
      signupProof !== null &&
      safeEqual(signupProof, guestSignupProof(accountId, account.passwordHash));
    const dropPassword = account.passwordHash !== null && !provenHere;
    await db
      .update(guestAccounts)
      .set({
        emailVerifiedAt: now,
        updatedAt: now,
        ...(dropPassword ? { passwordHash: null } : {}),
      })
      .where(eq(guestAccounts.id, accountId));
    dropped = dropPassword;
  }

  await linkGuestRecordsToAccount(accountId, account.email);
  return dropped;
}

/**
 * Attach the per-restaurant guest rows and loyalty cards of `email` to the
 * guest account. Only call this for an account whose address is verified.
 */
export async function linkGuestRecordsToAccount(
  accountId: string,
  email: string,
): Promise<void> {
  const address = email.trim().toLowerCase();
  await db
    .update(guests)
    .set({ accountId, updatedAt: new Date() })
    .where(and(eq(guests.email, address), isNull(guests.accountId)));
  await db
    .update(loyaltyCards)
    .set({ accountId, updatedAt: new Date() })
    .where(
      and(
        isNull(loyaltyCards.accountId),
        inArray(
          loyaltyCards.guestId,
          db
            .select({ id: guests.id })
            .from(guests)
            .where(and(eq(guests.accountId, accountId), eq(guests.email, address))),
        ),
      ),
    );
}

/**
 * Cookie that marks the browser in which a password was chosen for an
 * account whose address is not verified yet (sign-up, or a correct password
 * at login). Its value is a MAC over the account and the password hash, so
 * it needs no storage and stops matching when either changes.
 */
export const GUEST_SIGNUP_COOKIE = "platzeo_guest_signup";
export const GUEST_SIGNUP_COOKIE_MAX_AGE = 24 * 60 * 60;

export function guestSignupProof(accountId: string, passwordHash: string): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  // Without a secret nothing can be proven: return a value nobody can send.
  if (!secret) return crypto.randomBytes(32).toString("base64url");
  return crypto
    .createHmac("sha256", secret)
    .update(`guest-signup:${accountId}:${passwordHash}`)
    .digest("base64url");
}

/**
 * True when the account may be used with a password: the address has been
 * proven at least once. See `markEmailProven`.
 */
export function guestAccountIsVerified(account: {
  emailVerifiedAt: Date | null;
}): boolean {
  return account.emailVerifiedAt !== null;
}
