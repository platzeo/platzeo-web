import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { stripe, PLAN_PRICES } from "@/lib/stripe";

export async function GET() {
  const ctx = await authorize("platform.billing.read");
  if (ctx instanceof Response) return ctx;

  // Get plan breakdown from the database
  const planBreakdown = await db
    .select({
      plan: restaurants.plan,
      count: sql<number>`count(*)::int`,
    })
    .from(restaurants)
    .where(sql`${restaurants.status} IN ('active', 'trial')`)
    .groupBy(restaurants.plan);

  let mrr = 0;
  const plans: Record<
    string,
    { count: number; pricePerUnit: number; revenue: number }
  > = {};

  for (const row of planBreakdown) {
    const price = PLAN_PRICES[row.plan] ?? 0;
    const revenue = row.count * price;
    mrr += revenue;
    plans[row.plan] = {
      count: row.count,
      pricePerUnit: price,
      revenue,
    };
  }

  // Fetch active Stripe subscriptions for enriched data
  let stripeSubscriptions: {
    id: string;
    customerId: string;
    status: string;
    currentPeriodEnd: number;
    cancelAtPeriodEnd: boolean;
  }[] = [];

  try {
    const subs = await stripe.subscriptions.list({
      status: "all",
      limit: 100,
      expand: ["data.customer"],
    });

    stripeSubscriptions = subs.data.map((sub) => ({
      id: sub.id,
      customerId:
        typeof sub.customer === "string" ? sub.customer : sub.customer.id,
      status: sub.status,
      currentPeriodEnd: sub.items.data[0]?.current_period_end ?? null,
      cancelAtPeriodEnd: sub.cancel_at_period_end,
    }));
  } catch {
    // Stripe keys may not be configured yet - return DB-only data
  }

  return Response.json({
    mrr,
    plans,
    totalActiveRestaurants: planBreakdown.reduce((sum, r) => sum + r.count, 0),
    stripeSubscriptions,
  });
}
