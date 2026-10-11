/**
 * OAuth grants: the connections between a restaurant and an application.
 *
 * A grant is made when a person approves an application on the consent page
 * and the application exchanges its code. Its tokens are rows of
 * `oauth_tokens` that point at it; every refresh revokes one row and writes
 * the next, the grant stays.
 *
 * A grant ends when
 *  - somebody disconnects it in the admin ("Verbundene Anwendungen"),
 *  - the application revokes its token (POST /api/oauth/revoke),
 *  - it was not used for twelve months (`OAUTH_GRANT_IDLE_DAYS`): no API
 *    call and no refresh. A restaurant that closes for the winter keeps its
 *    website connection; a connection nobody remembers does not live for
 *    ever. Checked when the application next refreshes and whenever the list
 *    is read,
 *  - a refresh token that was already exchanged is presented again later
 *    than `REFRESH_REUSE_GRACE_MS` after the exchange: a copy of it is in
 *    somebody else's hands, and nobody can tell which side is the thief,
 *  - the same site is connected again for the same restaurant: the new
 *    grant replaces it (`replaced`). "The same site" is the same client and
 *    the same redirect URI, not the same host: two WordPress installs in
 *    folders of one host are two sites and keep a connection each (FA-5).
 *
 * It also stops working, without a row changing here, when the person who
 * gave it changes their password, leaves the restaurant's team or loses the
 * right the scope needs: those revoke the tokens or are checked on every
 * request (lib/permissions). A grant without a live token is not listed.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { oauthClients, oauthGrants, oauthTokens, restaurants, users } from "@/lib/db/schema";
import { change, recordEvent, type EventBy } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { isOAuthScope, OAUTH_SCOPES, splitScopeString } from "@/lib/permissions/oauth-scopes";

export const OAUTH_GRANT_IDLE_DAYS = 365;
const OAUTH_GRANT_IDLE_MS = OAUTH_GRANT_IDLE_DAYS * 86_400_000;

/**
 * Two requests of one application can refresh at the same moment (two page
 * views of a website right after the access token ran out). The second one
 * presents a token that was exchanged milliseconds ago; that is not a theft.
 */
export const REFRESH_REUSE_GRACE_MS = 60_000;

export type GrantEndReason = "disconnected" | "application" | "idle" | "replayed" | "replaced";
export type GrantRow = typeof oauthGrants.$inferSelect;

/** When the grant was last used; a grant that was never used counts from its start. */
export function grantLastActivity(grant: Pick<GrantRow, "createdAt" | "lastUsedAt">): Date {
  return grant.lastUsedAt && grant.lastUsedAt > grant.createdAt ? grant.lastUsedAt : grant.createdAt;
}

export function isGrantIdle(grant: Pick<GrantRow, "createdAt" | "lastUsedAt">, now: Date = new Date()): boolean {
  return now.getTime() - grantLastActivity(grant).getTime() > OAUTH_GRANT_IDLE_MS;
}

/** The day an unused grant ends. */
export function grantIdleDeadline(grant: Pick<GrantRow, "createdAt" | "lastUsedAt">): Date {
  return new Date(grantLastActivity(grant).getTime() + OAUTH_GRANT_IDLE_MS);
}

/** `https://www.example.de` for the redirect URI of a site, or null. */
export function siteOriginOf(redirectUri: string): string | null {
  try {
    const url = new URL(redirectUri);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** Host (with a port that is not the default) as shown to people. */
export function siteHostOf(siteOrigin: string | null): string | null {
  if (!siteOrigin) return null;
  try {
    return new URL(siteOrigin).host;
  } catch {
    return null;
  }
}

/**
 * The site a connection was made for, as a person recognises it: the host
 * and the folder of the install. Two WordPress installs in folders of one
 * host keep a connection each, and the host alone made their rows look the
 * same (S2CF-02). The folder is the path of the redirect URI up to
 * `/wp-admin`; for another application it is the whole path. Never the
 * query, which may carry a state.
 */
export function siteLabelOf(siteOrigin: string | null, redirectUri: string | null): string | null {
  const host = siteHostOf(siteOrigin);
  if (!host || !redirectUri) return host;
  try {
    const url = new URL(redirectUri);
    if (url.host !== host) return host;
    const admin = url.pathname.indexOf("/wp-admin");
    const path = (admin >= 0 ? url.pathname.slice(0, admin) : url.pathname).replace(/\/+$/, "");
    return path ? `${host}${decodeURI(path)}` : host;
  } catch {
    return host;
  }
}

/** What a stored scope string lets the application do, in words. */
export function scopeLabels(scope: string | null): string[] {
  return splitScopeString(scope)
    .filter(isOAuthScope)
    .filter((name) => OAUTH_SCOPES[name].available)
    .map((name) => OAUTH_SCOPES[name].description);
}

/**
 * End a grant: the grant row and every token of it. Returns the grant when
 * this call ended it, null when it was already ended or does not exist, so
 * the caller writes its audit entry once.
 */
export async function endGrant(
  grantId: string,
  reason: GrantEndReason,
  now: Date = new Date(),
): Promise<GrantRow | null> {
  return db.transaction(async (tx) => {
    const [grant] = await tx
      .update(oauthGrants)
      .set({ revokedAt: now, revokedReason: reason })
      .where(and(eq(oauthGrants.id, grantId), isNull(oauthGrants.revokedAt)))
      .returning();
    await tx
      .update(oauthTokens)
      .set({ revokedAt: now })
      .where(and(eq(oauthTokens.grantId, grantId), isNull(oauthTokens.revokedAt)));
    return grant ?? null;
  });
}

const END_SUMMARY: Record<Exclude<GrantEndReason, "disconnected">, string> = {
  application: "Anwendung hat ihre Verbindung selbst getrennt",
  idle: "Verbindung nach zwölf Monaten ohne Nutzung beendet",
  replayed: "Verbindung beendet, weil ein bereits getauschtes Token erneut vorgelegt wurde",
  replaced: "Frühere Verbindung beendet, weil die Website neu verbunden wurde",
};

async function grantLabel(grant: Pick<GrantRow, "clientId" | "siteOrigin">): Promise<string> {
  const [client] = await db
    .select({ name: oauthClients.name })
    .from(oauthClients)
    .where(eq(oauthClients.clientId, grant.clientId))
    .limit(1);
  const host = siteHostOf(grant.siteOrigin);
  const name = client?.name ?? grant.clientId;
  return host ? `${name} (${host})` : name;
}

/**
 * The audit entry of an ended grant, in the log of its restaurant. Never the
 * token or its hash. Never throws.
 *
 * `by` is the person who disconnected it in the admin. Without it the actor
 * is "System": the request carried nothing but the application's own token
 * (or no request at all, for an idle grant), and the person who once gave the
 * grant need not be the one who ended it. That person is in `meta.grantedBy`.
 */
export async function recordGrantEnded(
  grant: Pick<GrantRow, "clientId" | "userId" | "restaurantId" | "siteOrigin">,
  reason: GrantEndReason,
  options: { by?: EventBy } = {},
): Promise<void> {
  try {
    const label = await grantLabel(grant);
    const [person] = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
      .from(users)
      .where(eq(users.id, grant.userId))
      .limit(1);
    const [restaurant] = await db
      .select({ orgId: restaurants.orgId })
      .from(restaurants)
      .where(eq(restaurants.id, grant.restaurantId))
      .limit(1);
    await recordEvent(options.by ?? { system: "system" }, {
      action: "oauth.revoked",
      restaurantId: grant.restaurantId,
      organisationId: restaurant?.orgId ?? null,
      entity: { type: "oauth_client", id: grant.clientId, label },
      ...(reason === "disconnected" ? {} : { summary: `${END_SUMMARY[reason]}: ${label}` }),
      meta: { grantedBy: personName(person) },
    });
  } catch (err) {
    console.error("[oauth] could not record the end of a grant:", err);
  }
}

/** The person a grant belongs to, as the actor of a log entry; "System" when the account is gone. */
export async function grantActor(userId: string): Promise<EventBy> {
  const [person] = await db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return person ? { user: person } : { system: "system" };
}

/**
 * "Anwendung verbunden" in the log of the restaurant, by the person who gave
 * consent. Written when the application has exchanged its code, which is
 * when the connection comes into being: a consent whose code never arrives
 * at the application connects nothing (finding V2M-O2). Never throws.
 */
export async function recordGrantStarted(
  grant: Pick<GrantRow, "clientId" | "userId" | "restaurantId" | "siteOrigin" | "scope">,
): Promise<void> {
  try {
    const label = await grantLabel(grant);
    const [restaurant] = await db
      .select({ orgId: restaurants.orgId })
      .from(restaurants)
      .where(eq(restaurants.id, grant.restaurantId))
      .limit(1);
    await recordEvent(await grantActor(grant.userId), {
      action: "oauth.granted",
      restaurantId: grant.restaurantId,
      organisationId: restaurant?.orgId ?? null,
      entity: { type: "oauth_client", id: grant.clientId, label },
      // Scopes only, never the code or a token.
      changes: change("scopes", null, splitScopeString(grant.scope)),
    });
  } catch (err) {
    console.error("[oauth] could not record the start of a grant:", err);
  }
}

/** End the grants of a restaurant that ran out of time, with their audit entries. */
export async function endIdleGrants(restaurantId: string, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - OAUTH_GRANT_IDLE_MS);
  const idle = await db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(
      and(
        eq(oauthGrants.restaurantId, restaurantId),
        isNull(oauthGrants.revokedAt),
        sql`GREATEST(${oauthGrants.createdAt}, COALESCE(${oauthGrants.lastUsedAt}, ${oauthGrants.createdAt})) < ${before.toISOString()}::timestamptz`,
      ),
    );
  let ended = 0;
  for (const { id } of idle) {
    const grant = await endGrant(id, "idle", now);
    if (!grant) continue;
    ended += 1;
    await recordGrantEnded(grant, "idle");
  }
  return ended;
}

export type ConnectedApplication = {
  id: string;
  clientId: string;
  /** Registered name of the application. */
  name: string;
  /** Host of the site it was connected for; null for old connections. */
  host: string | null;
  /** Host and folder of the install, to tell two installs of one host apart. */
  site: string | null;
  /** An AI assistant connected over the MCP server (lib/mcp). */
  assistant: boolean;
  /** What it may do, in words. */
  scopes: string[];
  connectedAt: string;
  connectedBy: string;
  lastUsedAt: string | null;
  /** The day it ends if it stays unused. */
  endsIfUnusedAt: string;
};

/**
 * The connections of a restaurant that work today: not ended, and with at
 * least one token that was not revoked (a password change of the person who
 * gave the grant revokes the tokens and leaves the grant row alone).
 */
export async function listConnectedApplications(
  restaurantId: string,
  now: Date = new Date(),
): Promise<ConnectedApplication[]> {
  await endIdleGrants(restaurantId, now);
  const rows = await db
    .select({
      grant: oauthGrants,
      clientName: oauthClients.name,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
    })
    .from(oauthGrants)
    .innerJoin(users, eq(users.id, oauthGrants.userId))
    .leftJoin(oauthClients, eq(oauthClients.clientId, oauthGrants.clientId))
    .where(
      and(
        eq(oauthGrants.restaurantId, restaurantId),
        isNull(oauthGrants.revokedAt),
        sql`EXISTS (SELECT 1 FROM ${oauthTokens} WHERE ${oauthTokens.grantId} = ${oauthGrants.id} AND ${oauthTokens.revokedAt} IS NULL)`,
      ),
    )
    .orderBy(desc(oauthGrants.createdAt));

  return rows.map(({ grant, clientName, firstName, lastName, email }) => ({
    id: grant.id,
    clientId: grant.clientId,
    name: clientName ?? grant.clientId,
    host: siteHostOf(grant.siteOrigin),
    // An assistant is known by its host; its callback path means nothing to
    // people, and an app on a device has no host at all.
    site: grant.resource ? siteHostOf(grant.siteOrigin) : siteLabelOf(grant.siteOrigin, grant.redirectUri),
    assistant: grant.resource !== null,
    scopes: scopeLabels(grant.scope),
    connectedAt: grant.createdAt.toISOString(),
    connectedBy: personName({ id: grant.userId, firstName, lastName, email }),
    lastUsedAt: grant.lastUsedAt ? grant.lastUsedAt.toISOString() : null,
    endsIfUnusedAt: grantIdleDeadline(grant).toISOString(),
  }));
}
