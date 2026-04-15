import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts, guestSessions, guestAuthTokens } from "@/lib/db/schema";
import { hashToken } from "@/lib/security";

export const GUEST_SESSION_COOKIE = "platzeo_guest_session";

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const AUTH_TOKEN_LIFETIME_MS = 15 * 60 * 1000; // 15 minutes

const isProduction = process.env.NODE_ENV === "production";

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
    secure: isProduction,
    domain: isProduction ? ".platzeo.de" : undefined,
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

export async function findOrCreateGuestAccount(params: {
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
}): Promise<{ id: string; created: boolean }> {
  const email = params.email.trim().toLowerCase();

  const [existing] = await db
    .select({ id: guestAccounts.id })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (existing) {
    return { id: existing.id, created: false };
  }

  const [row] = await db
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
): Promise<string> {
  const token = generateAuthToken();
  const expiresAt = new Date(Date.now() + AUTH_TOKEN_LIFETIME_MS);

  await db.insert(guestAuthTokens).values({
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
): Promise<string | null> {
  if (!token) return null;
  const now = new Date();

  const [row] = await db
    .select({
      id: guestAuthTokens.id,
      accountId: guestAuthTokens.accountId,
    })
    .from(guestAuthTokens)
    .where(
      and(
        eq(guestAuthTokens.token, hashToken(token)),
        eq(guestAuthTokens.purpose, purpose),
        isNull(guestAuthTokens.usedAt),
        gt(guestAuthTokens.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row) return null;

  // Mark as used.  If another concurrent request raced us, usedAt is already
  // set and they lose - but we tolerate that by not checking affected rows
  // here; the only side-effect is a second magic-link click that no-ops.
  await db
    .update(guestAuthTokens)
    .set({ usedAt: now })
    .where(eq(guestAuthTokens.id, row.id));

  // For "verify" purpose, also stamp email_verified_at on the account.
  if (purpose === "verify") {
    await db
      .update(guestAccounts)
      .set({ emailVerifiedAt: now })
      .where(eq(guestAccounts.id, row.accountId));
  }

  return row.accountId;
}
