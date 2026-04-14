import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { generateApplePass } from "@/lib/loyalty/apple-pass";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  const { slug, id } = await params;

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
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.slug, slug)))
    .limit(1);

  if (!row) return new Response("Not found", { status: 404 });
  const { card, program, restaurant, guest } = row;
  if (card.status !== "active") return new Response("Card inactive", { status: 403 });

  const base = process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";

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
    webServiceBaseUrl: base,
    authenticationToken: card.qrToken, // reuse for phase 2; can be rotated later
  });

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.apple.pkpass",
      "Content-Disposition": `attachment; filename="${card.cardNumber}.pkpass"`,
    },
  });
}
