/**
 * Who is calling: a signed-in person (browser session), a paired staff-app
 * device, an API key or an OAuth access token.
 *
 * This file only establishes identity. What the caller may do is decided in
 * access.ts; routes call authorize() (authorize.ts) and never this directly.
 */
import { headers } from "next/headers";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiKeys, oauthClients, oauthGrants, oauthTokens, staffDevices, users } from "@/lib/db/schema";
import { hashToken } from "@/lib/security";
import { sanitizePermissions, type Permission } from "./catalogue";

export const STAFF_TOKEN_PREFIX = "plz_staff_";
export const OAUTH_TOKEN_PREFIX = "plz_at_";
export const STAFF_APP_CLIENT_ID = "staff-app";

export type ActorKind = "session" | "device" | "api_key" | "oauth";

/** The account behind a caller. `role` is the account role (users.role). */
export type AccountUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Only meaningful above the restaurant (platform and organisation roles). */
  role: string;
  orgId: string | null;
};

export type Identity =
  | { kind: "session"; user: AccountUser }
  | {
      kind: "device";
      user: AccountUser;
      tokenId: string;
      tokenExpiresAt: Date;
      deviceId: string;
      deviceName: string;
      restaurantId: string;
      /** null = no limit beyond the role and the hard device limit. */
      devicePermissions: Permission[] | null;
    }
  | {
      kind: "api_key";
      /** The creator, if the account still exists. Keys belong to the restaurant. */
      user: AccountUser | null;
      apiKeyId: string;
      restaurantId: string;
      scopes: Permission[];
    }
  | {
      kind: "oauth";
      user: AccountUser;
      tokenId: string;
      clientId: string;
      /** Registered name of the application, for the activity log. */
      clientName: string | null;
      restaurantId: string | null;
      scope: string;
      /** The server the token is for (RFC 8707); null for the public API. */
      resource: string | null;
    };

const accountColumns = {
  id: users.id,
  email: users.email,
  firstName: users.firstName,
  lastName: users.lastName,
  role: users.role,
  orgId: users.orgId,
  sessionVersion: users.sessionVersion,
};

async function loadAccount(userId: string) {
  const [row] = await db.select(accountColumns).from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

function toAccountUser(row: NonNullable<Awaited<ReturnType<typeof loadAccount>>>): AccountUser {
  return {
    id: row.id,
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    role: row.role,
    orgId: row.orgId,
  };
}

function bearerToken(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match ? match[1].trim() : null;
}

/** Browser session. Re-reads the account so role changes apply at once. */
export async function sessionIdentity(): Promise<Identity | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const row = await loadAccount(id);
  if (!row) return null;
  // A password change or reset bumps the version: older sessions end.
  if ((session.user.sessionVersion ?? 0) !== row.sessionVersion) return null;
  return { kind: "session", user: toAccountUser(row) };
}

/**
 * Staff-app session (`plz_staff_…`). Valid only while the device exists and
 * is not locked. Whether the person is still a member of the restaurant is
 * checked in access.ts, on every request.
 */
export async function deviceIdentity(token: string): Promise<Identity | null> {
  if (!token.startsWith(STAFF_TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({
      tokenId: oauthTokens.id,
      userId: oauthTokens.userId,
      expiresAt: oauthTokens.expiresAt,
      deviceId: staffDevices.id,
      deviceName: staffDevices.name,
      restaurantId: staffDevices.restaurantId,
      deviceUserId: staffDevices.userId,
      lockedAt: staffDevices.lockedAt,
      permissions: staffDevices.permissions,
    })
    .from(oauthTokens)
    .innerJoin(staffDevices, eq(staffDevices.id, oauthTokens.deviceId))
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        eq(oauthTokens.clientId, STAFF_APP_CLIENT_ID),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!row || row.lockedAt || row.deviceUserId !== row.userId) return null;
  const account = await loadAccount(row.userId);
  if (!account) return null;
  return {
    kind: "device",
    user: toAccountUser(account),
    tokenId: row.tokenId,
    tokenExpiresAt: row.expiresAt,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    restaurantId: row.restaurantId,
    devicePermissions: row.permissions === null ? null : sanitizePermissions(row.permissions),
  };
}

/** API key (`X-API-Key`). Bound to one restaurant, carries its own scopes. */
export async function apiKeyIdentity(key: string): Promise<Identity | null> {
  const [row] = await db
    .select({
      id: apiKeys.id,
      userId: apiKeys.userId,
      restaurantId: apiKeys.restaurantId,
      scopes: apiKeys.scopes,
      expiresAt: apiKeys.expiresAt,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.key, hashToken(key)), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!row) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;

  // Fire and forget: the response does not wait for the bookkeeping.
  db.update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.id))
    .then(() => {})
    .catch(() => {});

  const account = row.userId ? await loadAccount(row.userId) : null;
  return {
    kind: "api_key",
    user: account ? toAccountUser(account) : null,
    apiKeyId: row.id,
    restaurantId: row.restaurantId,
    scopes: sanitizePermissions(row.scopes),
  };
}

/** OAuth access token (`plz_at_…`), never a staff-app session. */
export async function oauthIdentity(token: string): Promise<Identity | null> {
  if (!token.startsWith(OAUTH_TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({
      id: oauthTokens.id,
      userId: oauthTokens.userId,
      clientId: oauthTokens.clientId,
      scope: oauthTokens.scope,
      restaurantId: oauthTokens.restaurantId,
      grantId: oauthTokens.grantId,
      resource: oauthTokens.resource,
      clientName: oauthClients.name,
    })
    .from(oauthTokens)
    .leftJoin(oauthClients, eq(oauthClients.clientId, oauthTokens.clientId))
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!row || row.clientId === STAFF_APP_CLIENT_ID) return null;
  const account = await loadAccount(row.userId);
  if (!account) return null;

  // "Zuletzt verwendet" of the connection (lib/oauth/grants.ts), written at
  // most every ten minutes. Fire and forget, like the API key above.
  if (row.grantId) {
    db.update(oauthGrants)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(oauthGrants.id, row.grantId),
          sql`(${oauthGrants.lastUsedAt} IS NULL OR ${oauthGrants.lastUsedAt} < now() - interval '10 minutes')`,
        ),
      )
      .then(() => {})
      .catch(() => {});
  }
  return {
    kind: "oauth",
    user: toAccountUser(account),
    tokenId: row.id,
    clientId: row.clientId,
    clientName: row.clientName ?? null,
    restaurantId: row.restaurantId,
    scope: row.scope ?? "",
    resource: row.resource ?? null,
  };
}

/**
 * Resolve the caller, trying only the kinds the route accepts.
 *
 * A request that presents a token is judged by that token alone: an invalid
 * bearer never falls back to a cookie that happens to be there as well.
 */
export async function resolveIdentity(accept: readonly ActorKind[]): Promise<Identity | null> {
  const h = await headers();
  const bearer = bearerToken(h.get("authorization"));

  if (bearer?.startsWith(STAFF_TOKEN_PREFIX)) {
    return accept.includes("device") ? deviceIdentity(bearer) : null;
  }
  if (bearer?.startsWith(OAUTH_TOKEN_PREFIX)) {
    return accept.includes("oauth") ? oauthIdentity(bearer) : null;
  }
  const apiKey = h.get("x-api-key");
  if (apiKey && accept.includes("api_key")) {
    return apiKeyIdentity(apiKey);
  }
  if (accept.includes("session")) {
    return sessionIdentity();
  }
  return null;
}
