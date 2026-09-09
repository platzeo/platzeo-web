import { stripe } from "@/lib/stripe";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  isStaffDeviceIdentity,
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";

export async function POST() {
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
