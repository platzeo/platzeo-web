import { stripe } from "@/lib/stripe";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function POST() {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (!user) return errorRes!;

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant?.stripeCustomerId) {
    return Response.json(
      { error: "No billing account found. Please subscribe to a plan first." },
      { status: 400 }
    );
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: restaurant.stripeCustomerId,
    return_url: `${process.env.AUTH_URL}/admin/settings`,
  });

  return Response.json({ url: session.url });
}
