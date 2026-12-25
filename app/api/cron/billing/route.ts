import { runBillingCron, runBillingNightly } from "@/lib/billing/cron";
import { cronRefusal, runCronJob } from "@/lib/cron";
import { getStripe, stripeConfigured } from "@/lib/stripe";

/**
 * GET /api/cron/billing[?job=hourly|nightly]
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>`.
 *
 * hourly (default): trial reminders (4 days, 1 day, on the day), trial
 * expiry, payment reminders (day 0, 3, 7, 12) and the pause on day 14, usage
 * mails (80 %, 100 %, packs used up, closed), due downgrades, ended add-ons,
 * refunds and disputes that found no purchase in a day.
 *
 * nightly: reconcile every subscription with Stripe (only when a key is
 * set), compare pack-credit balances with their ledger and guests' payments
 * with Stripe, prune the Stripe event log.
 *
 * Safe to call as often as you like: each mail goes out once.
 */
export async function GET(request: Request) {
  const refusal = cronRefusal(request);
  if (refusal) return refusal;

  const job = new URL(request.url).searchParams.get("job") ?? "hourly";
  if (job === "nightly") {
    const report = await runCronJob(
      "billing-nightly",
      () => runBillingNightly(new Date(), stripeConfigured() ? getStripe() : null),
      (r) => r.reconcileErrors === 0,
    );
    return Response.json({ job, ...report });
  }
  if (job !== "hourly") {
    return Response.json({ error: "Unknown job" }, { status: 400 });
  }
  return Response.json({ job, ...(await runCronJob("billing-hourly", () => runBillingCron())) });
}
