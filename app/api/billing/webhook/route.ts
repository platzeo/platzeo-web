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

  // Idempotency + atomicity: Stripe retries until it sees a 2xx. The event
  // id is recorded and the handler runs in ONE transaction, so
  //   - a duplicate delivery short-circuits (the insert hits the PK), and
  //   - a handler failure rolls the id back out again, so Stripe's retry
  //     re-processes the event instead of finding it "already handled".
  let duplicate = false;
  try {
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(stripeEvents)
        .values({ id: event.id, type: event.type })
        .onConflictDoNothing({ target: stripeEvents.id })
        .returning({ id: stripeEvents.id });
      if (inserted.length === 0) {
        duplicate = true;
        return;
      }
      await handleEvent(tx, event);
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `Stripe webhook ${event.type} (${event.id}) failed, rolled back for retry:`,
      message,
    );
    return Response.json({ error: "Webhook handler failed" }, { status: 500 });
  }

  if (duplicate) {
    return Response.json({ received: true, duplicate: true });
  }
  return Response.json({ received: true });
}

// ── Event handling ────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Plan = "starter" | "pro" | "kette";
type Restaurant = typeof restaurants.$inferSelect;
type RestaurantStatus = Restaurant["status"];

async function handleEvent(tx: Tx, event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const restaurantId = session.metadata?.restaurantId;
      const plan = session.metadata?.plan;
      if (!restaurantId) return;

      // Save Stripe IDs and activate restaurant
      await tx
        .update(restaurants)
        .set({
          stripeCustomerId: customerIdOf(session.customer),
          stripeSubscriptionId: subscriptionIdOf(session.subscription),
          ...(plan && plan in PLAN_PRICES ? { plan: plan as Plan } : {}),
          status: "active",
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurantId));
      return;
    }

    case "customer.subscription.updated": {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId = customerIdOf(subscription.customer);
      const restaurant = await findRestaurant(tx, subscription.id, customerId);
      if (!restaurant) {
        console.warn(
          `subscription.updated for unknown subscription ${subscription.id} / customer ${customerId}`,
        );
        return;
      }

      // Determine new plan from price
      const priceId = subscription.items.data[0]?.price?.id;
      const newPlan = priceId ? planFromPriceId(priceId) : null;
      const newStatus = statusFromSubscription(subscription, restaurant);

      await tx
        .update(restaurants)
        .set({
          ...(newPlan ? { plan: newPlan } : {}),
          ...(newStatus ? { status: newStatus } : {}),
          // If we only matched via the customer fallback, link the
          // subscription so the direct lookup works next time.
          stripeSubscriptionId: subscription.id,
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurant.id));
      return;
    }

    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      const restaurant = await findRestaurant(
        tx,
        subscription.id,
        customerIdOf(subscription.customer),
      );
      if (!restaurant) return;

      await tx
        .update(restaurants)
        .set({
          status: "suspended",
          stripeSubscriptionId: null,
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurant.id));
      return;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const subRef = invoice.parent?.subscription_details?.subscription;
      const subscriptionId =
        typeof subRef === "string" ? subRef : (subRef?.id ?? null);
      const customerId = customerIdOf(invoice.customer);

      const restaurant = await findRestaurant(tx, subscriptionId, customerId);
      if (!restaurant) {
        console.warn(
          `Payment failed for unknown customer ${customerId} (invoice ${invoice.id}, subscription ${subscriptionId})`,
        );
        return;
      }

      // No status change here: Stripe moves the subscription to past_due /
      // unpaid and sends customer.subscription.updated, which is where the
      // status mapping lives. This is the audit trail for the failed charge.
      console.warn(
        `Payment failed for restaurant ${restaurant.id} (${restaurant.name}): invoice ${invoice.id}, subscription ${subscriptionId}, amount_due ${invoice.amount_due} ${invoice.currency}, attempt ${invoice.attempt_count}`,
      );
      return;
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────

/**
 * Map Stripe's subscription status onto restaurants.status.
 * Returns null when the current status should be kept.
 */
function statusFromSubscription(
  subscription: Stripe.Subscription,
  restaurant: Restaurant,
): RestaurantStatus | null {
  switch (subscription.status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      // Dunning in progress: Stripe keeps retrying the charge. Keep serving
      // the restaurant and leave the paper trail in the logs; there is no
      // dunning column on restaurants (yet) to note it in.
      console.warn(
        `Subscription ${subscription.id} for restaurant ${restaurant.id} (${restaurant.name}) is ${subscription.status}; keeping status "active" while Stripe retries`,
      );
      return "active";
    case "canceled":
    case "incomplete_expired":
    case "paused":
      return "suspended";
    case "incomplete":
      // First payment not completed yet; checkout.session.completed
      // activates once it goes through.
      return null;
    default:
      console.warn(
        `Unhandled subscription status "${subscription.status}" for restaurant ${restaurant.id}; status unchanged`,
      );
      return null;
  }
}

/** Look the restaurant up by subscription id first, then by customer id. */
async function findRestaurant(
  tx: Tx,
  subscriptionId: string | null,
  customerId: string | null,
): Promise<Restaurant | null> {
  if (subscriptionId) {
    const [bySubscription] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.stripeSubscriptionId, subscriptionId))
      .limit(1);
    if (bySubscription) return bySubscription;
  }
  if (customerId) {
    const [byCustomer] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.stripeCustomerId, customerId))
      .limit(1);
    if (byCustomer) return byCustomer;
  }
  return null;
}

function customerIdOf(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined,
): string | null {
  if (!customer) return null;
  return typeof customer === "string" ? customer : customer.id;
}

function subscriptionIdOf(
  subscription: string | Stripe.Subscription | null | undefined,
): string | null {
  if (!subscription) return null;
  return typeof subscription === "string" ? subscription : subscription.id;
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
