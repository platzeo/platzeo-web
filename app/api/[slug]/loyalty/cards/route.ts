import { db } from "@/lib/db";
import { restaurants, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { issueCard } from "@/lib/loyalty/issuance";
import { sendLoyaltyCardIssuedEmail } from "@/lib/email";
import { z } from "zod";

const bodySchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  phone: z.string().max(50).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  // Rate-limit: 5 requests/hour per IP per restaurant
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";
  const rl = checkRateLimit(`loyalty_issue:${slug}:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.allowed) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json();
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name, slug: restaurants.slug })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) return Response.json({ error: "Restaurant not found" }, { status: 404 });

  const [program] = await db
    .select({ active: loyaltyPrograms.active, rewardTitle: loyaltyPrograms.rewardTitle })
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurant.id))
    .limit(1);
  if (!program?.active) {
    return Response.json({ error: "Loyalty program not available" }, { status: 404 });
  }

  try {
    const card = await issueCard({
      restaurantId: restaurant.id,
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      consent: true, // guest submitted the form themselves
    });

    const base = process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";
    const cardUrl = `${base}/${slug}/loyalty/${card.cardId}`;
    await sendLoyaltyCardIssuedEmail({
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      restaurantName: restaurant.name,
      cardNumber: card.cardNumber,
      cardUrl,
      appleWalletUrl: `${cardUrl}/apple.pkpass`,
      googleWalletUrl: `${cardUrl}/google-save`,
      rewardTitle: program.rewardTitle,
    });

    return Response.json({ ok: true });
  } catch (err) {
    console.error("[loyalty] Public issue failed:", err);
    return Response.json({ error: "Could not issue card" }, { status: 500 });
  }
}
