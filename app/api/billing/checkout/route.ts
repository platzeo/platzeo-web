import { stripe, PLAN_PRICE_IDS } from "@/lib/stripe";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  isStaffDeviceIdentity,
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";

export async function POST(request: Request) {
  // Expired trials must still reach billing so they can subscribe.
  const [user, restaurantId, errorRes] = await requireRestaurantAuth({
    allowExpiredTrial: true,
  });
  if (!user) return errorRes!;
  // Staff-app device tokens never manage billing, regardless of role.
  if (isStaffDeviceIdentity(user)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();
  const { plan } = body as { plan: string };

  const priceId = PLAN_PRICE_IDS[plan];
  if (!priceId) {
    return Response.json({ error: "Invalid plan" }, { status: 400 });
  }

  // Fetch restaurant to check for existing Stripe customer
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  // Reuse existing Stripe customer or let Checkout create one
  const sessionParams: Parameters<typeof stripe.checkout.sessions.create>[0] = {
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${process.env.AUTH_URL}/admin/dashboard?checkout=success`,
    cancel_url: `${process.env.AUTH_URL}/admin/settings?checkout=cancelled`,
    client_reference_id: restaurantId,
    metadata: { restaurantId, plan },
  };

  if (restaurant.stripeCustomerId) {
    sessionParams.customer = restaurant.stripeCustomerId;
  } else {
    sessionParams.customer_email = restaurant.ownerEmail || user.email;
  }

  const session = await stripe.checkout.sessions.create(sessionParams);

  return Response.json({ url: session.url });
}
