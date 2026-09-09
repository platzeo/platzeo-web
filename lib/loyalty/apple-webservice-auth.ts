import { eq, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { loyaltyCards } from "@/lib/db/schema";
import { safeEqual } from "@/lib/security";

/**
 * Shared request validation for the Apple PassKit web service routes.
 *
 * The authenticationToken baked into every .pkpass is the card's qrToken;
 * serial numbers are either the card's appleSerialNumber or its id (both
 * UUIDs). Anything that doesn't look like one is rejected before touching
 * the database so unknown / malformed serials are indistinguishable from
 * bad tokens (401, never 404).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidSerial(serialNumber: string): boolean {
  return UUID_RE.test(serialNumber);
}

/** True when the pass type in the URL is the one we issue passes for. */
export function isOurPassType(passTypeIdentifier: string): boolean {
  const expected = process.env.APPLE_WALLET_PASS_TYPE_ID?.trim();
  return Boolean(expected) && passTypeIdentifier === expected;
}

/** Extract the token from `Authorization: ApplePass <token>`. */
export function parseApplePassAuth(req: Request): string | null {
  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^ApplePass\s+(.+)$/i.exec(authHeader);
  return match ? match[1].trim() : null;
}

/**
 * Look up the card by serial and verify the token in constant time.
 * Returns the card id or null (caller answers 401 either way).
 */
export async function authCardBySerial(
  serialNumber: string,
  token: string,
): Promise<{ id: string } | null> {
  if (!isUuidSerial(serialNumber) || !token) return null;
  const [row] = await db
    .select({ id: loyaltyCards.id, qrToken: loyaltyCards.qrToken })
    .from(loyaltyCards)
    .where(
      or(
        eq(loyaltyCards.appleSerialNumber, serialNumber),
        eq(loyaltyCards.id, serialNumber),
      ),
    )
    .limit(1);
  if (!row) return null;
  if (!safeEqual(row.qrToken, token)) return null;
  return { id: row.id };
}
