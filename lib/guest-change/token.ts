/** The link in a guest's mail and the reservation behind it. */
import { createHmac } from "crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservationManageTokens, reservations } from "@/lib/db/schema";
import { isUuid } from "@/lib/api-errors";
import { generateSecureToken, hashToken } from "@/lib/security";

export async function reservationOfToken(token: string, restaurantId?: string) {
  const [row] = await db
    .select({ reservation: reservations })
    .from(reservationManageTokens)
    .innerJoin(reservations, eq(reservations.id, reservationManageTokens.reservationId))
    .where(
      and(
        eq(reservationManageTokens.token, hashToken(token)),
        ...(restaurantId ? [eq(reservations.restaurantId, restaurantId)] : []),
      ),
    )
    .limit(1);
  return row?.reservation ?? null;
}

/**
 * The link from a guest account. The same one each time, so opening the page
 * ten times leaves one row and not ten.
 */
export async function accountManageToken(reservationId: string, accountId: string): Promise<string> {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  const token = secret
    ? createHmac("sha256", createHmac("sha256", secret).update("platzeo:account-manage-link:v1").digest())
        .update(`${accountId}:${reservationId}`)
        .digest("base64url")
    : generateSecureToken(32);
  await db
    .insert(reservationManageTokens)
    .values({ reservationId, token: hashToken(token) })
    .onConflictDoNothing({ target: reservationManageTokens.token });
  return token;
}

/**
 * What the calendar and the times of the booking page can be narrowed to:
 * `areaId` where the restaurant lets guests choose, and `token` for a guest
 * who moves a reservation and may take its table again.
 */
export async function bookingDaysFilter(
  restaurant: { id: string; areaChoiceEnabled: boolean },
  query: URLSearchParams,
): Promise<{ areaId: string | null; exceptReservationId: string | null }> {
  const areaId = query.get("areaId");
  const token = query.get("token");
  const own = token && token.length <= 512 ? await reservationOfToken(token, restaurant.id) : null;
  return {
    areaId: restaurant.areaChoiceEnabled && isUuid(areaId) ? areaId : null,
    exceptReservationId: own?.id ?? null,
  };
}
