/**
 * Why a staff-app device lost its session when its rows are gone.
 *
 * Removing a person from a restaurant's team deletes their devices there,
 * and the session tokens go with the device rows; deleting an account
 * cascades the same way. A tablet that then asks for its session finds no
 * row at all and was told "nicht mehr gekoppelt", as if somebody had removed
 * the tablet. The true reason is that its person left the team (findings
 * MA-19, V2M-D1).
 *
 * So before the rows go, the hash of every session token of those devices
 * is noted for 30 days: a row in `rate_limits`, the table for small things
 * that end by themselves, under `staff-ended:<hash>`. It holds nothing but
 * the hash the token table held, and `pruneRateLimits` deletes it an hour
 * after `reset_at`. The session route answers `removed_from_team` for a
 * token it finds there.
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { oauthTokens, rateLimits } from "@/lib/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Conn = typeof db | Tx;

export const ENDED_SESSION_NOTE_DAYS = 30;

const keyOf = (tokenHash: string) => `staff-ended:${tokenHash}`;

/** Note the session tokens of `deviceIds`. Call before the device rows are deleted. */
export async function noteDeviceSessionsOfLeaver(conn: Conn, deviceIds: readonly string[]): Promise<number> {
  if (deviceIds.length === 0) return 0;
  const tokens = await conn
    .select({ hash: oauthTokens.accessToken })
    .from(oauthTokens)
    .where(inArray(oauthTokens.deviceId, [...deviceIds]));
  if (tokens.length === 0) return 0;
  const resetAt = new Date(Date.now() + ENDED_SESSION_NOTE_DAYS * 86_400_000);
  await conn
    .insert(rateLimits)
    .values(tokens.map((t) => ({ key: keyOf(t.hash), count: 1, resetAt })))
    .onConflictDoNothing();
  return tokens.length;
}

/** Was this token (by its hash) the session of a device whose person left the team? */
export async function wasSessionOfLeaver(tokenHash: string, now: Date = new Date()): Promise<boolean> {
  const [note] = await db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, keyOf(tokenHash)), gt(rateLimits.resetAt, now)))
    .limit(1);
  return Boolean(note);
}
