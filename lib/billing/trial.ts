/**
 * When a trial ends. Nobody loses their booking page for not paying while
 * nobody can pay: a trial ends only once the Stripe keys and BILLING_STARTS_ON
 * (YYYY-MM-DD) are set, and never sooner than 14 days after that day.
 */
import { zonedDateTime } from "@/lib/dates";
import { stripeConfigured } from "@/lib/stripe";
import { BILLING_TIMEZONE, trialEndFor } from "./time";

function billingStart(): string | null {
  // The test server has no key, on purpose, and still tests ended trials.
  if (!stripeConfigured() && process.env.PLATZEO_TEST_BUILD !== "1") return null;
  const day = (process.env.BILLING_STARTS_ON ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/** Do trials end at all? */
export const trialsEnd = () => billingStart() !== null;

/** The end that applies to a stored trial end; null: the trial runs on. */
export function effectiveTrialEnd(stored: Date | null): Date | null {
  const start = billingStart();
  if (!stored || !start) return null;
  const earliest = trialEndFor(zonedDateTime(start, "12:00", BILLING_TIMEZONE));
  return stored.getTime() > earliest.getTime() ? stored : earliest;
}
