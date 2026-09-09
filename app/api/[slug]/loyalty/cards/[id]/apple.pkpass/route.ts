import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { generateApplePass } from "@/lib/loyalty/apple-pass";
import { errorHtmlResponse } from "@/lib/error-page";
import { restaurantOrigin } from "@/lib/restaurant-url";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    return await handle(params);
  } catch (err) {
    console.error("[apple.pkpass] failed:", err);
    return errorHtmlResponse({
      title: "Apple Wallet Pass konnte nicht erstellt werden",
      message:
        "Der Pass f\u00fcr Apple Wallet konnte gerade nicht generiert werden. Bitte versuchen Sie es sp\u00e4ter erneut.",
      detail:
        process.env.NODE_ENV !== "production" && err instanceof Error ? err.message : undefined,
    });
  }
}

async function handle(
  params: Promise<{ slug: string; id: string }>,
): Promise<Response> {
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

  if (!row) {
    return errorHtmlResponse({
      status: 404,
      title: "Karte nicht gefunden",
      message: "Diese Treuekarte existiert nicht oder geh\u00f6rt nicht zu diesem Restaurant.",
    });
  }
  const { card, program, restaurant, guest } = row;
  if (card.status !== "active") {
    return errorHtmlResponse({
      status: 403,
      title: "Karte inaktiv",
      message: "Diese Treuekarte ist nicht mehr aktiv und kann nicht mehr zu Apple Wallet hinzugef\u00fcgt werden.",
    });
  }

  const base = restaurantOrigin(slug);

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
      unitNameSingular: program.unitNameSingular,
      unitNamePlural: program.unitNamePlural,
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
