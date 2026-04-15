import { stripe, PLAN_PRICES } from "@/lib/stripe";
import { db } from "@/lib/db";
import { restaurants, stripeEvents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";

/** Webhook must receive the raw body for signature verification */
export async function POST(request: Request) {
  const body = await request.text();
  const sig = request.headers.get("stripe-signature");

  if (!sig) {
    return Response.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!,
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Webhook signature verification failed:", message);
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Idempotency: Stripe retries until it sees a 2xx. Record each event id
  // atomically and short-circuit on duplicates so side-effects fire once.
  const inserted = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type })
    .onConflictDoNothing({ target: stripeEvents.id })
    .returning({ id: stripeEvents.id });
  if (inserted.length === 0) {
    return Response.json({ received: true, duplicate: true });
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const restaurantId = session.metadata?.restaurantId;
      const plan = session.metadata?.plan;

      if (!restaurantId) break;

      // Save Stripe IDs and activate restaurant
      await db
        .update(restaurants)
        .set({
          stripeCustomerId: session.customer as string,
          stripeSubscriptionId: session.subscription as string,
          ...(plan && plan in PLAN_PRICES
            ? { plan: plan as "starter" | "pro" | "kette" }
            : {}),
          status: "active",
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurantId));

      break;
    }

    case "customer.subscription.updated": {
      const subscription = event.data.object as Stripe.Subscription;
      const restaurant = await findRestaurantBySubscription(subscription.id);
      if (!restaurant) break;

      // Determine new plan from price
      const priceId = subscription.items.data[0]?.price?.id;
      const newPlan = priceId ? planFromPriceId(priceId) : null;

      await db
        .update(restaurants)
        .set({
          ...(newPlan ? { plan: newPlan } : {}),
          status:
            subscription.status === "active" ? "active" : restaurant.status,
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurant.id));

      break;
    }

    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      const restaurant = await findRestaurantBySubscription(subscription.id);
      if (!restaurant) break;

      await db
        .update(restaurants)
        .set({
          status: "suspended",
          stripeSubscriptionId: null,
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurant.id));

      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const subRef = invoice.parent?.subscription_details?.subscription;
      const subscriptionId = typeof subRef === "string" ? subRef : subRef?.id;

      if (!subscriptionId) break;

      const restaurant = await findRestaurantBySubscription(subscriptionId);
      if (!restaurant) break;

      // Flag restaurant - could extend with email notifications later
      console.warn(
        `Payment failed for restaurant ${restaurant.id} (${restaurant.name}), subscription ${subscriptionId}`,
      );
      break;
    }
  }

  return Response.json({ received: true });
}

// ── Helpers ───────────────────────────────────────────────────────

async function findRestaurantBySubscription(subscriptionId: string) {
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.stripeSubscriptionId, subscriptionId))
    .limit(1);
  return restaurant ?? null;
}

function planFromPriceId(priceId: string): "starter" | "pro" | "kette" | null {
  const priceStarter = process.env.STRIPE_PRICE_STARTER;
  const pricePro = process.env.STRIPE_PRICE_PRO;
  const priceKette = process.env.STRIPE_PRICE_KETTE;

  if (priceId === priceStarter) return "starter";
  if (priceId === pricePro) return "pro";
  if (priceId === priceKette) return "kette";
  return null;
}
