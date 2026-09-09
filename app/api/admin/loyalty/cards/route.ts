import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, guests, restaurants } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { ensureLoyaltyProgram, issueCard } from "@/lib/loyalty/issuance";
import { sendLoyaltyCardIssuedEmail } from "@/lib/email";
import { appleWalletUrl, cardPageUrl, googleWalletUrl } from "@/lib/restaurant-url";
import { z } from "zod";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const program = await ensureLoyaltyProgram(restaurantId);

  const rows = await db
    .select({
      id: loyaltyCards.id,
      cardNumber: loyaltyCards.cardNumber,
      qrToken: loyaltyCards.qrToken,
      stampCount: loyaltyCards.stampCount,
      pointsBalance: loyaltyCards.pointsBalance,
      redeemedCount: loyaltyCards.redeemedCount,
      status: loyaltyCards.status,
      issuedAt: loyaltyCards.issuedAt,
      lastUsedAt: loyaltyCards.lastUsedAt,
      expiresAt: loyaltyCards.expiresAt,
      adminNotes: loyaltyCards.adminNotes,
      guestId: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      hasAccount: guests.accountId,
    })
    .from(loyaltyCards)
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(eq(loyaltyCards.programId, program.id))
    .orderBy(desc(loyaltyCards.issuedAt));

  return Response.json(
    rows.map((r) => ({
      ...r,
      hasAccount: !!r.hasAccount,
    }))
  );
}

const issueSchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  phone: z.string().max(50).optional(),
  sendEmail: z.boolean().optional().default(true),
  initialStamps: z.number().int().min(0).max(1000).optional(),
  initialPoints: z.number().int().min(0).max(1_000_000).optional(),
  expiresAt: z.union([z.string().datetime(), z.null()]).optional(),
  adminNotes: z.string().max(2000).optional(),
});

export async function POST(req: Request) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await req.json();
  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  try {
    const expiresAt =
      parsed.data.expiresAt === undefined
        ? undefined
        : parsed.data.expiresAt === null
        ? null
        : new Date(parsed.data.expiresAt);

    const card = await issueCard({
      restaurantId,
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      consent: true, // staff-issued; staff confirms consent on the form
      initialStamps: parsed.data.initialStamps,
      initialPoints: parsed.data.initialPoints,
      expiresAt,
      adminNotes: parsed.data.adminNotes,
    });

    let emailSent: boolean | null = null;
    if (parsed.data.sendEmail) {
      const [restaurant] = await db
        .select({ name: restaurants.name, slug: restaurants.slug })
        .from(restaurants)
        .where(eq(restaurants.id, restaurantId))
        .limit(1);
      const [program] = await db
        .select({ rewardTitle: loyaltyPrograms.rewardTitle })
        .from(loyaltyPrograms)
        .where(eq(loyaltyPrograms.restaurantId, restaurantId))
        .limit(1);

      const slug = restaurant?.slug ?? "";
      // The helper resolves void and swallows transport errors, so this
      // only catches hard failures - never claim success beyond that.
      try {
        await sendLoyaltyCardIssuedEmail({
          email: parsed.data.email,
          firstName: parsed.data.firstName,
          restaurantName: restaurant?.name ?? "",
          cardNumber: card.cardNumber,
          cardUrl: cardPageUrl(slug, card.cardId),
          appleWalletUrl: appleWalletUrl(slug, card.cardId),
          googleWalletUrl: googleWalletUrl(slug, card.cardId),
          rewardTitle: program?.rewardTitle ?? "",
        });
        emailSent = true;
      } catch (err) {
        console.error("[loyalty] issue email failed:", err);
        emailSent = false;
      }
    }

    return Response.json({ ...card, emailSent }, { status: card.created ? 201 : 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to issue card";
    return Response.json({ error: message }, { status: 400 });
  }
}
