import { db } from "@/lib/db";
import { effectiveCardStatus } from "@/lib/loyalty/card-state";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { eq, or } from "drizzle-orm";
import { generateApplePass, generateEmptyApplePass } from "@/lib/loyalty/apple-pass";
import {
  isOurPassType,
  isUuidSerial,
  parseApplePassAuth,
} from "@/lib/loyalty/apple-webservice-auth";
import { isPassToEmpty, passWasEmptied } from "@/lib/loyalty/wallet-retire";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { safeEqual } from "@/lib/security";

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
  const { passTypeIdentifier, serialNumber } = await params;

  // Wrong pass type, malformed serial, missing/invalid token and unknown
  // serial all answer 401 so the endpoint can't be used to enumerate cards.
  if (!isOurPassType(passTypeIdentifier) || !isUuidSerial(serialNumber)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const token = parseApplePassAuth(req);
  if (!token) {
    return new Response("Unauthorized", { status: 401 });
  }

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

  // The card is deleted: the phone gets a pass with nothing of the guest in it.
  if (!row && (await isPassToEmpty(serialNumber, token))) {
    const empty = await generateEmptyApplePass(serialNumber);
    await passWasEmptied(serialNumber, token);
    return new Response(new Uint8Array(empty), {
      status: 200,
      headers: { "Content-Type": "application/vnd.apple.pkpass", "Last-Modified": new Date().toUTCString() },
    });
  }
  if (!row || !safeEqual(row.card.qrToken, token)) {
    return new Response("Unauthorized", { status: 401 });
  }
  // Blocked, or past its date whatever the status says: the pass is gone.
  if (effectiveCardStatus(row.card) !== "active") {
    return new Response("Gone", { status: 410 });
  }

  const { card, program, restaurant, guest } = row;

  // Apple sends If-Modified-Since with the Last-Modified we returned last
  // time (second precision); answer 304 when nothing changed since.
  const ims = req.headers.get("if-modified-since");
  if (ims) {
    const imsMs = Date.parse(ims);
    if (
      !Number.isNaN(imsMs) &&
      Math.floor(new Date(card.updatedAt).getTime() / 1000) <= Math.floor(imsMs / 1000)
    ) {
      return new Response(null, { status: 304 });
    }
  }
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
