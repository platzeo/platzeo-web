/**
 * Tokens and requests that have done their job and only hold personal data
 * from then on: an address, a user agent, the fact that somebody asked for a
 * reset. Nothing deleted them before (finding MF-13). The nightly prune job
 * (GET /api/cron/events?job=prune) calls this.
 *
 * What goes, 30 days after it stopped being of any use:
 *  - password-reset and activation links that were used, and reset links,
 *    login codes and logins without their second step that ran out. An
 *    activation link that was never used stays: it is how the
 *    team page knows that an account still waits for its password;
 *  - changes of a login address that were confirmed, cancelled, undone or
 *    ran out (the 30 days leave room for the objection link's 7);
 *  - team invitations that were answered, withdrawn or ran out;
 *  - sessions of guest accounts that ended or ran out, and one-time links of
 *    guest accounts that were used or ran out;
 *  - staff-app pairing codes that were used or ran out;
 *  - OAuth authorization codes that were exchanged or ran out;
 *  - rows of `oauth_tokens` (the tokens of connected applications and the
 *    sessions of staff-app devices live there) that were revoked, and rows
 *    without a refresh token that ran out;
 *  - OAuth clients that registered themselves (MCP clients, RFC 7591) and
 *    have no living connection: nobody connected them, or every connection
 *    ended. Anybody can register one, so they must not pile up.
 *
 * A token row is NOT deleted for being past `expires_at` alone: that date
 * is the end of the access token, an hour after it was issued, and the row
 * of a living connection carries the refresh token the application comes
 * back with months later. Refresh tokens have no end date by decision; a
 * connection ends through its grant (lib/oauth/grants.ts), which revokes
 * the row. A row without a refresh token (a device session) is over when
 * its date has passed.
 */
import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  emailChangeRequests,
  guestAuthTokens,
  guestSessions,
  oauthAuthorizationCodes,
  oauthClients,
  oauthTokens,
  passwordResetTokens,
  staffLoginTokens,
  teamInvitations,
} from "@/lib/db/schema";

export const ACCOUNT_TOKEN_RETENTION_DAYS = 30;

export type AccountTokenPrune = {
  passwordLinks: number;
  emailChanges: number;
  teamInvitations: number;
  guestSessions: number;
  guestLinks: number;
  pairingCodes: number;
  oauthCodes: number;
  oauthTokens: number;
  oauthClients: number;
};

export async function pruneAccountTokens(now: Date = new Date()): Promise<AccountTokenPrune> {
  const cutoff = new Date(now.getTime() - ACCOUNT_TOKEN_RETENTION_DAYS * 24 * 60 * 60 * 1000);

  const passwordLinks = await db
    .delete(passwordResetTokens)
    .where(
      or(
        and(isNotNull(passwordResetTokens.usedAt), lt(passwordResetTokens.usedAt, cutoff)),
        and(
          inArray(passwordResetTokens.purpose, ["reset", "code", "login", "two_factor"]),
          lt(passwordResetTokens.expiresAt, cutoff),
        ),
      ),
    )
    .returning({ id: passwordResetTokens.id });

  const emailChanges = await db
    .delete(emailChangeRequests)
    .where(
      or(
        and(ne(emailChangeRequests.status, "pending"), lt(emailChangeRequests.resolvedAt, cutoff)),
        and(eq(emailChangeRequests.status, "pending"), lt(emailChangeRequests.expiresAt, cutoff)),
      ),
    )
    .returning({ id: emailChangeRequests.id });

  const invitations = await db
    .delete(teamInvitations)
    .where(
      or(
        and(ne(teamInvitations.status, "pending"), lt(teamInvitations.respondedAt, cutoff)),
        and(eq(teamInvitations.status, "pending"), lt(teamInvitations.expiresAt, cutoff)),
      ),
    )
    .returning({ id: teamInvitations.id });

  const sessions = await db
    .delete(guestSessions)
    .where(
      or(
        lt(guestSessions.expiresAt, cutoff),
        and(isNotNull(guestSessions.revokedAt), lt(guestSessions.revokedAt, cutoff)),
      ),
    )
    .returning({ id: guestSessions.id });

  const guestLinks = await db
    .delete(guestAuthTokens)
    .where(
      or(
        lt(guestAuthTokens.expiresAt, cutoff),
        and(isNotNull(guestAuthTokens.usedAt), lt(guestAuthTokens.usedAt, cutoff)),
      ),
    )
    .returning({ id: guestAuthTokens.id });

  const pairingCodes = await db
    .delete(staffLoginTokens)
    .where(
      or(
        lt(staffLoginTokens.expiresAt, cutoff),
        and(isNotNull(staffLoginTokens.usedAt), lt(staffLoginTokens.usedAt, cutoff)),
      ),
    )
    .returning({ id: staffLoginTokens.id });

  const oauthCodes = await db
    .delete(oauthAuthorizationCodes)
    .where(
      or(
        lt(oauthAuthorizationCodes.expiresAt, cutoff),
        and(isNotNull(oauthAuthorizationCodes.consumedAt), lt(oauthAuthorizationCodes.consumedAt, cutoff)),
      ),
    )
    .returning({ id: oauthAuthorizationCodes.id });

  const tokens = await db
    .delete(oauthTokens)
    .where(
      or(
        and(isNotNull(oauthTokens.revokedAt), lt(oauthTokens.revokedAt, cutoff)),
        and(isNull(oauthTokens.revokedAt), isNull(oauthTokens.refreshToken), lt(oauthTokens.expiresAt, cutoff)),
      ),
    )
    .returning({ id: oauthTokens.id });

  const clients = await db
    .delete(oauthClients)
    .where(
      and(
        eq(oauthClients.dynamic, true),
        lt(oauthClients.createdAt, cutoff),
        // Written out with table names: Drizzle leaves them off the columns
        // of a fragment, and "client_id" would then be the inner table's.
        sql`NOT EXISTS (SELECT 1 FROM "oauth_grants" g WHERE g."client_id" = "oauth_clients"."client_id" AND g."revoked_at" IS NULL)`,
        sql`NOT EXISTS (SELECT 1 FROM "oauth_authorization_codes" c WHERE c."client_id" = "oauth_clients"."client_id" AND c."expires_at" > now())`,
      ),
    )
    .returning({ id: oauthClients.id });

  return {
    passwordLinks: passwordLinks.length,
    emailChanges: emailChanges.length,
    teamInvitations: invitations.length,
    guestSessions: sessions.length,
    guestLinks: guestLinks.length,
    pairingCodes: pairingCodes.length,
    oauthCodes: oauthCodes.length,
    oauthTokens: tokens.length,
    oauthClients: clients.length,
  };
}
