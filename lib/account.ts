import { db } from "@/lib/db";
import {
  organisations,
  passwordResetTokens,
  restaurants,
  users,
} from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { sendPasswordResetEmail, sendUserInviteEmail } from "@/lib/email";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import type { PlatformScope } from "@/lib/api-auth";
import { PLATFORM_ROLES, RESTAURANT_ROLES } from "@/lib/api-auth";

/**
 * Shared helpers for staff-account management (invites, resets, scoping).
 *
 * Tokens: `password_reset_tokens` doubles as the invite-token table. The
 * `purpose` column tells the two apart so an admin-triggered reset mail
 * does not make the "please activate your account" banner reappear, and
 * so "resend invite" only burns invite links.
 */

export type TokenPurpose = "invite" | "reset";

export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;

export const PASSWORD_MIN_LENGTH = 8;

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

/** Marks every unused token of `userId` (optionally only one purpose) as used. */
export async function burnUserTokens(userId: string, purpose?: TokenPurpose) {
  await db
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResetTokens.userId, userId),
        isNull(passwordResetTokens.usedAt),
        purpose ? eq(passwordResetTokens.purpose, purpose) : undefined,
      ),
    );
}

/**
 * Issues a fresh single-use token for the user. Older unused tokens with
 * the same purpose are burned first so exactly one link is live at a time.
 * Returns the absolute URL to mail out (raw token is never stored).
 */
export async function issueUserToken(
  userId: string,
  purpose: TokenPurpose,
): Promise<{ url: string; expiresAt: Date }> {
  await burnUserTokens(userId, purpose);

  const token = generateSecureToken(32);
  const ttl = purpose === "invite" ? INVITE_TTL_MS : RESET_TTL_MS;
  const expiresAt = new Date(Date.now() + ttl);

  await db.insert(passwordResetTokens).values({
    userId,
    token: hashToken(token),
    purpose,
    expiresAt,
  });

  const path = purpose === "invite" ? "/invite" : "/reset-password";
  const url = `${appBaseUrl()}${path}?token=${encodeURIComponent(token)}`;
  return { url, expiresAt };
}

type MailUser = { id: string; email: string; firstName: string };

/** Issues an invite token and mails it. Resolves to whether the mail went out. */
export async function sendInviteToUser(user: MailUser): Promise<boolean> {
  const { url } = await issueUserToken(user.id, "invite");
  try {
    return await sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl: url,
    });
  } catch (err) {
    console.error("[account] invite mail failed:", err);
    return false;
  }
}

/** Issues a reset token and mails it. Resolves to whether the mail went out. */
export async function sendResetToUser(user: MailUser): Promise<boolean> {
  const { url } = await issueUserToken(user.id, "reset");
  try {
    return await sendPasswordResetEmail({
      email: user.email,
      firstName: user.firstName,
      resetUrl: url,
    });
  } catch (err) {
    console.error("[account] reset mail failed:", err);
    return false;
  }
}

// ─── Scoping ──────────────────────────────────────────────────────

export type ManagedUser = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  orgId: string | null;
};

const platformRoleSet = new Set<string>(PLATFORM_ROLES);
const restaurantRoleSet = new Set<string>(RESTAURANT_ROLES);

/** Roles the caller may assign to users they manage. */
export function assignableRoles(scope: PlatformScope): readonly string[] {
  return scope.orgId === null ? [...PLATFORM_ROLES, ...RESTAURANT_ROLES] : RESTAURANT_ROLES;
}

/**
 * Whether the caller may *see* `target` in the platform area. Platform
 * admins see everyone; org owners see the members of their organisation
 * (never platform admins).
 */
export function canViewUser(scope: PlatformScope, target: ManagedUser): boolean {
  if (scope.orgId === null) return true;
  return target.orgId === scope.orgId && target.role !== "platform_admin";
}

/**
 * Whether the caller may *modify* `target` (edit, delete, set password, …).
 * Platform admins may touch anyone; org owners only restaurant-level
 * accounts inside their own organisation.
 */
export function canManageUser(scope: PlatformScope, target: ManagedUser): boolean {
  if (scope.orgId === null) return true;
  if (target.orgId !== scope.orgId) return false;
  if (platformRoleSet.has(target.role)) return false;
  return restaurantRoleSet.has(target.role);
}

/**
 * Loads the user `id` and checks that the caller is allowed to access it
 * (`mode: "write"` = manage, `"read"` = view). Returns [user, null] or
 * [null, Response] with 404 / 403.
 */
export async function loadManagedUser(
  scope: PlatformScope,
  id: string,
  mode: "read" | "write" = "write",
): Promise<[ManagedUser, null] | [null, Response]> {
  const [target] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);

  if (!target || !canViewUser(scope, target)) {
    return [null, Response.json({ error: "Nutzer nicht gefunden" }, { status: 404 })];
  }
  if (mode === "write" && !canManageUser(scope, target)) {
    return [
      null,
      Response.json(
        { error: "Sie dürfen diesen Nutzer nicht verwalten" },
        { status: 403 },
      ),
    ];
  }
  return [target, null];
}

/** The restaurant if it exists and lies inside the caller's scope, else null. */
export async function restaurantInScope(
  scope: PlatformScope,
  restaurantId: string,
): Promise<{ id: string; name: string; orgId: string | null } | null> {
  const [r] = await db
    .select({ id: restaurants.id, name: restaurants.name, orgId: restaurants.orgId })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  if (!r) return null;
  if (scope.orgId !== null && r.orgId !== scope.orgId) return null;
  return r;
}

/** Whether an organisation exists and lies inside the caller's scope. */
export async function organisationInScope(
  scope: PlatformScope,
  orgId: string,
): Promise<boolean> {
  if (scope.orgId !== null) return orgId === scope.orgId;
  const [o] = await db
    .select({ id: organisations.id })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  return !!o;
}

/** Looks up a user by (normalised) e-mail. */
export async function findUserByEmail(email: string): Promise<ManagedUser | null> {
  const [u] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .limit(1);
  return u ?? null;
}

/**
 * Default membership role when attaching a user to a restaurant: reuse
 * the account role if it is a restaurant-level one, otherwise "host".
 */
export function defaultMembershipRole(userRole: string): string {
  return restaurantRoleSet.has(userRole) ? userRole : "host";
}

/** Postgres unique-violation check (e.g. concurrent invite of same e-mail). */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";
}
