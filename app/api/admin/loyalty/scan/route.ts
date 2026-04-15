import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { z } from "zod";

const schema = z.object({
  qrToken: z.string().min(8).max(128),
});

/**
 * POST /api/admin/loyalty/scan
 * Look up a loyalty card by its QR token (scoped to caller's restaurant).
 * Returns 404 if the token doesn't match any card for this restaurant.
 */
export async function POST(req: Request) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid payload", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      guest: guests,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(
      and(
        eq(loyaltyCards.qrToken, parsed.data.qrToken),
        eq(loyaltyPrograms.restaurantId, restaurantId),
      ),
    )
    .limit(1);

  if (!row) {
    return Response.json({ error: "Karte nicht gefunden" }, { status: 404 });
  }

  return Response.json({
    card: {
      id: row.card.id,
      cardNumber: row.card.cardNumber,
      stampCount: row.card.stampCount,
      pointsBalance: row.card.pointsBalance,
      redeemedCount: row.card.redeemedCount,
      status: row.card.status,
      expiresAt: row.card.expiresAt,
    },
    program: {
      id: row.program.id,
      mode: row.program.mode,
      stampsRequired: row.program.stampsRequired,
      pointsPerVisit: row.program.pointsPerVisit,
      rewardTitle: row.program.rewardTitle,
    },
    guest: {
      id: row.guest.id,
      firstName: row.guest.firstName,
      lastName: row.guest.lastName,
      email: row.guest.email,
    },
  });
}
