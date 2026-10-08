import { db } from "@/lib/db";
import {
  loyaltyCards,
  loyaltyPrograms,
  guests,
  restaurants,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { sendLoyaltyCardIssuedEmail } from "@/lib/email";
import { appleWalletUrl, cardPageUrl, googleWalletUrl } from "@/lib/restaurant-url";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.cards.update");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      guest: guests,
      restaurant: restaurants,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return notFound("Not found");

  const { card, program, guest, restaurant } = row;
  if (!guest.email) {
    return Response.json({ error: "Guest has no email" }, { status: 400 });
  }

  // sendLoyaltyCardIssuedEmail resolves void; transport failures are logged
  // there and swallowed, so only a throw can be detected here.
  let emailSent = false;
  try {
    await sendLoyaltyCardIssuedEmail({
      email: guest.email,
      firstName: guest.firstName,
      restaurantName: restaurant.name,
      cardNumber: card.cardNumber,
      cardUrl: cardPageUrl(restaurant.slug, card.id),
      appleWalletUrl: appleWalletUrl(restaurant.slug, card.id),
      googleWalletUrl: googleWalletUrl(restaurant.slug, card.id),
      rewardTitle: program.rewardTitle ?? "",
    });
    emailSent = true;
  } catch (err) {
    console.error("[loyalty] resend-email failed:", err);
  }

  if (!emailSent) {
    return Response.json(
      { ok: false, emailSent: false, error: "E-Mail konnte nicht gesendet werden" },
      { status: 502 },
    );
  }
  return Response.json({ ok: true, emailSent: true });
}
