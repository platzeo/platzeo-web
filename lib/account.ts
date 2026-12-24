import { db } from "@/lib/db";
import {
  organisations,
  passwordResetTokens,
  restaurants,
  users,
} from "@/lib/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { sendPasswordResetEmail, sendUserInviteEmail } from "@/lib/email";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import { revokeAccountTokens } from "@/lib/permissions/team";
import { forgetTwoFactorAttempts, removeTwoFactor } from "@/lib/two-factor/store";
import { isUuid } from "@/lib/api-errors";
import {
  BUILT_IN_ROLES,
  BUILT_IN_ROLE_KEYS,
  MEMBERSHIP_ROLES,
  isBuiltInRole,
  isMembershipRole,
} from "@/lib/permissions/roles";

/**
 * The reach of a caller in the /platform area, as `authorize()` returns it
 * for platform and organisation permissions: `orgId === null` is
 * platform-wide, otherwise everything is limited to that organisation.
 */
export type PlatformScope = { orgId: string | null };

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

/**
 * Store a new password hash for an account and end everything that was
 * signed in with the old one: browser sessions (through `session_version`),
 * staff-app sessions and OAuth grants. Open invite and reset links are
 * burned, so none of them can undo the change. API keys stay: they belong to
 * the restaurant, not to the person. Returns the new session version.
 */
export async function setAccountPassword(userId: string, passwordHash: string): Promise<number> {
  const version = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({
        passwordHash,
        hasPassword: true,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({ sessionVersion: users.sessionVersion });
    await revokeAccountTokens(tx, userId);
    return row?.sessionVersion ?? 0;
  });
  await burnUserTokens(userId);
  await forgetTwoFactorAttempts(userId, "after_password");
  return version;
}

/**
 * Takes the second step of a login off an account whose person lost phone
 * and backup codes. Ends everything that is signed in, like a new password:
 * browsers, paired staff devices (the lost phone may be one) and connected
 * apps. False when the account has no second step.
 */
export async function resetTwoFactor(userId: string): Promise<boolean> {
  if ((await removeTwoFactor(userId, (tx) => revokeAccountTokens(tx, userId))) === null) return false;
  await forgetTwoFactorAttempts(userId, "all");
  return true;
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

/** What the activation mail says about why the account exists (PF-02). */
export type InviteContext = {
  /** The restaurant the account was created for. */
  restaurantName?: string | null;
  /** The person of the platzeo team who created the account or sends the mail again. */
  inviterName?: string | null;
};

/** Issues an invite token and mails it. Resolves to whether the mail went out. */
export async function sendInviteToUser(user: MailUser, context: InviteContext = {}): Promise<boolean> {
  const { url } = await issueUserToken(user.id, "invite");
  try {
    return await sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl: url,
      restaurantName: context.restaurantName ?? null,
      inviterName: context.inviterName ?? null,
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

/** True for account roles that act on the whole platform. */
function isPlatformLevelRole(role: string): boolean {
  return isBuiltInRole(role) && BUILT_IN_ROLES[role].level === "platform";
}

/** Account roles that act on the whole platform; an organisation owner never sees these accounts. */
export const PLATFORM_LEVEL_ROLES = BUILT_IN_ROLE_KEYS.filter(
  (r) => BUILT_IN_ROLES[r].level === "platform",
);

/** Account roles that can manage every user: the platform cannot lose its last one. */
const USER_ADMIN_ROLES = BUILT_IN_ROLE_KEYS.filter((r) =>
  (BUILT_IN_ROLES[r].permissions as readonly string[]).includes("platform.users.manage"),
);

/**
 * True when `userId` is the only account left that can manage all users.
 * Demoting or deleting it would lock everybody out of the platform area.
 */
export async function isLastPlatformAdmin(userId: string): Promise<boolean> {
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.role, USER_ADMIN_ROLES));
  return admins.some((a) => a.id === userId) && admins.length === 1;
}

/**
 * ACCOUNT roles the caller may give to users they manage. Platform-wide
 * callers may give any; an organisation owner only restaurant-level ones.
 */
export function assignableRoles(scope: PlatformScope): readonly string[] {
  return scope.orgId === null ? BUILT_IN_ROLE_KEYS : MEMBERSHIP_ROLES;
}

/**
 * MEMBERSHIP roles the caller may give. A membership never carries a role
 * above the restaurant, whoever asks.
 */
export function assignableMembershipRoles(): readonly string[] {
  return MEMBERSHIP_ROLES;
}

/**
 * Whether the caller may *see* `target` in the platform area. Platform
 * admins see everyone; org owners see the members of their organisation
 * (never platform admins).
 */
export function canViewUser(scope: PlatformScope, target: ManagedUser): boolean {
  if (scope.orgId === null) return true;
  return target.orgId === scope.orgId && !isPlatformLevelRole(target.role);
}

/**
 * Whether the caller may *modify* `target` (edit, delete, set password, …).
 * Platform admins may touch anyone; org owners only restaurant-level
 * accounts inside their own organisation.
 */
export function canManageUser(scope: PlatformScope, target: ManagedUser): boolean {
  if (scope.orgId === null) return true;
  if (target.orgId !== scope.orgId) return false;
  return isMembershipRole(target.role);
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
  // An id that cannot be one is answered like a missing account, not with
  // the database's error.
  if (!isUuid(id)) {
    return [null, Response.json({ error: "Nutzer nicht gefunden", code: "NOT_FOUND" }, { status: 404 })];
  }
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
    return [null, Response.json({ error: "Nutzer nicht gefunden", code: "NOT_FOUND" }, { status: 404 })];
  }
  if (mode === "write" && !canManageUser(scope, target)) {
    return [
      null,
      Response.json(
        { error: "Sie dürfen diesen Nutzer nicht verwalten", code: "FORBIDDEN" },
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
  if (!isUuid(restaurantId)) return null;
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
  if (!isUuid(orgId)) return false;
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
  return isMembershipRole(userRole) ? userRole : "host";
}

/** Postgres unique-violation check (e.g. concurrent invite of same e-mail). */
export function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: string; cause?: { code?: string } };
  // Drizzle wraps the driver error, so the Postgres code may sit on `cause`.
  return e.code === "23505" || e.cause?.code === "23505";
}
