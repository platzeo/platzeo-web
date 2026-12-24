import { runBillingCron, runBillingNightly } from "@/lib/billing/cron";
import { safeEqual } from "@/lib/security";
import { getStripe, stripeConfigured } from "@/lib/stripe";

/**
 * GET /api/cron/billing[?job=hourly|nightly]
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>`.
 *
 * hourly (default): trial reminders (4 days, 1 day, on the day), trial
 * expiry, payment reminders (day 0, 3, 7, 12) and the pause on day 14, usage
 * mails (80 %, 100 %, grace, stopped), due downgrades, ended add-ons,
 * refunds and disputes that found no purchase in a day.
 *
 * nightly: reconcile every subscription with Stripe (only when a key is
 * set), compare pack-credit balances with their ledger, prune the Stripe
 * event log.
 *
 * Safe to call as often as you like: each mail goes out once.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!presented || !safeEqual(presented, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const job = new URL(request.url).searchParams.get("job") ?? "hourly";
  if (job === "nightly") {
    const report = await runBillingNightly(new Date(), stripeConfigured() ? getStripe() : null);
    return Response.json({ job, ...report });
  }
  if (job !== "hourly") {
    return Response.json({ error: "Unknown job" }, { status: 400 });
  }
  return Response.json({ job, ...(await runBillingCron()) });
}
