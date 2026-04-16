import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { eq, or } from "drizzle-orm";
import { generateApplePass } from "@/lib/loyalty/apple-pass";
import { restaurantOrigin } from "@/lib/restaurant-url";

/**
 * Apple PassKit Web Service - fetch latest pass.
 *
 * GET /v1/passes/{passTypeIdentifier}/{serialNumber}
 *   Authorization: ApplePass <authenticationToken>
 *
 * Apple Wallet calls this after being pinged (phase 2) or when the user
 * refreshes a pass. Re-signs the current card state and returns the .pkpass
 * binary. Validates the Authorization header against the card's qrToken
 * (which we use as the authenticationToken; see apple.pkpass route).
 */
export async function GET(
  req: Request,
  {
    params,
  }: { params: Promise<{ passTypeIdentifier: string; serialNumber: string }> },
) {
  const { serialNumber } = await params;

  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^ApplePass\s+(.+)$/i.exec(authHeader);
  if (!match) {
    return new Response("Unauthorized", { status: 401 });
  }
  const token = match[1].trim();

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      restaurant: restaurants,
      guest: guests,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(
      or(
        eq(loyaltyCards.appleSerialNumber, serialNumber),
        eq(loyaltyCards.id, serialNumber),
      ),
    )
    .limit(1);

  if (!row) return new Response("Not found", { status: 404 });
  if (row.card.qrToken !== token) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (row.card.status !== "active") {
    return new Response("Gone", { status: 410 });
  }

  const { card, program, restaurant, guest } = row;
  const buffer = await generateApplePass({
    card: {
      id: card.id,
      cardNumber: card.cardNumber,
      qrToken: card.qrToken,
      stampCount: card.stampCount,
      pointsBalance: card.pointsBalance,
      redeemedCount: card.redeemedCount,
      appleSerialNumber: card.appleSerialNumber ?? card.id,
      expiresAt: card.expiresAt,
    },
    program: {
      mode: program.mode,
      stampsRequired: program.stampsRequired,
      rewardTitle: program.rewardTitle,
      rewardDescription: program.rewardDescription,
      terms: program.terms,
      primaryColor: program.primaryColor,
      slug: program.slug,
    },
    restaurant: {
      name: restaurant.name,
      phone: restaurant.phone ?? "",
      address: restaurant.address ?? "",
      primaryColor: restaurant.primaryColor ?? "#14422b",
    },
    guest: { firstName: guest.firstName, lastName: guest.lastName },
    webServiceBaseUrl: restaurantOrigin(restaurant.slug),
    authenticationToken: card.qrToken,
  });

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.apple.pkpass",
      "Last-Modified": new Date(card.updatedAt).toUTCString(),
    },
  });
}
