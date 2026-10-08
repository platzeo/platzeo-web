/**
 * Tokens and requests that have done their job and only hold personal data
 * from then on: an address, a user agent, the fact that somebody asked for a
 * reset. Nothing deleted them before (finding MF-13). The nightly prune job
 * (GET /api/cron/events?job=prune) calls this.
 *
 * What goes, 30 days after it stopped being of any use:
 *  - password-reset and activation links that were used, and reset links that
 *    ran out. An activation link that was never used stays: it is how the
 *    team page knows that an account still waits for its password;
 *  - changes of a login address that were confirmed, cancelled, undone or
 *    ran out (the 30 days leave room for the objection link's 7);
 *  - team invitations that were answered, withdrawn or ran out;
 *  - sessions of guest accounts that ended or ran out, and one-time links of
 *    guest accounts that were used or ran out;
 *  - staff-app pairing codes that were used or ran out.
 *
 * OAuth codes and tokens are not touched here: refresh tokens have no end
 * date by decision, and their clean-up belongs to the OAuth work.
 */
import { and, eq, isNotNull, lt, ne, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  emailChangeRequests,
  guestAuthTokens,
  guestSessions,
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
};

export async function pruneAccountTokens(now: Date = new Date()): Promise<AccountTokenPrune> {
  const cutoff = new Date(now.getTime() - ACCOUNT_TOKEN_RETENTION_DAYS * 24 * 60 * 60 * 1000);

  const passwordLinks = await db
    .delete(passwordResetTokens)
    .where(
      or(
        and(isNotNull(passwordResetTokens.usedAt), lt(passwordResetTokens.usedAt, cutoff)),
        and(eq(passwordResetTokens.purpose, "reset"), lt(passwordResetTokens.expiresAt, cutoff)),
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

  return {
    passwordLinks: passwordLinks.length,
    emailChanges: emailChanges.length,
    teamInvitations: invitations.length,
    guestSessions: sessions.length,
    guestLinks: guestLinks.length,
    pairingCodes: pairingCodes.length,
  };
}
