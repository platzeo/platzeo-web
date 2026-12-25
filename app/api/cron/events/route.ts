import { pruneAccountTokens } from "@/lib/account-retention";
import { pruneBookingEvents } from "@/lib/analytics/booking-events-retention";
import { pruneRateLimits } from "@/lib/api-rate-limit";
import { pruneApiIdempotencyKeys } from "@/lib/api-v1-idempotency";
import { answerJob, attempt, cronRefusal } from "@/lib/cron";
import { checkDueDomains } from "@/lib/custom-domain";
import { drainRestaurantMail } from "@/lib/events/mail/drain";
import { drainGuestMail } from "@/lib/events/mail/guest-drain";
import { drainPushOutbox } from "@/lib/events/push/drain";
import { pruneEvents } from "@/lib/events/retention";
import { runGuestRetention } from "@/lib/guests/retention";
import { workOnPayments } from "@/lib/payments/work";
import { pruneImports, resumeImports } from "@/lib/import/job";
import { drainNewsletter } from "@/lib/integrations/newsletter";
import { takeOverUnsubscribes } from "@/lib/integrations/unsubscribes";
import { markNoShows } from "@/lib/no-shows";
import { pruneIdempotencyKeys } from "@/lib/loyalty/idempotency";
import { emptyWallets } from "@/lib/loyalty/wallet-retire";
import { outdateChangeRequests } from "@/lib/guest-change";
import { checkWaitlists, pruneWaitlist } from "@/lib/waitlist";
import { dispatchCreated } from "@/lib/reservation-webhooks";
import { continueSeries } from "@/lib/series";
import { settleUnansweredTexts } from "@/lib/sms/credits";
import { drainGuestTexts } from "@/lib/sms/drain";
import { deliverDue } from "@/lib/vouchers/mail";
import { forgetOldVouchers } from "@/lib/vouchers/people";
import { drainWebhookOutbox, pruneWebhooks } from "@/lib/webhooks";

/**
 * GET /api/cron/events[?job=push|prune]
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>`.
 *
 * push (default, every minute): sends what is left in the outboxes. Each
 * server process already does so right after a change; this is the net under
 * it (a process that died, a delivery that has to be repeated).
 *  - Push notifications (lib/events/push/drain.ts).
 *  - `webhooks`: the retries of customers' webhooks. The first attempt is
 *    made by the process that handled the change (lib/webhooks.ts).
 *  - `mail`: mails to restaurants about what guests did online, and in the
 *    morning the summary of the day for the restaurants that asked for one
 *    (lib/events/mail/drain.ts).
 *  - Vouchers are sent on the day the buyer chose (lib/vouchers/mail.ts).
 *  - `guestMail`: mails to guests (lib/events/mail/guest-drain.ts).
 *  - `guestTexts`: text messages to them (lib/sms/drain.ts).
 *  - `newsletter`: sign-ups and withdrawals for the connected newsletter
 *    services (lib/integrations/newsletter.ts).
 *  - `domains`: where the restaurants' own names point (lib/custom-domain).
 *  - `waitlist`: offers that ran out, and tables that became free for
 *    somebody who waits (lib/waitlist).
 *  - Changes guests asked for whose time has come (lib/guest-change).
 *  - `payments`: what is left to ask of Stripe for guests' payments: holds
 *    whose 15 minutes are over, refunds, cards to remove (lib/payments/work.ts).
 *  - An import whose process is gone goes on (lib/import/job.ts).
 *  - `noShows`: reservations nobody came for (lib/no-shows.ts).
 * All run next to each other: many waitlists, a webhook receiver that is slow
 * or a long import hold up nothing else. A part that fails counts as null or
 * `broken` in the answer, and the run as failed (500).
 *
 * prune (nightly): asks the newsletter services who unsubscribed there
 * (lib/integrations/unsubscribes.ts), makes the next dates of reservations that
 * repeat (lib/series), anonymises guests 36 months after their last visit or
 * booking (lib/guests/retention.ts), takes the names of deleted guests off
 * their passes (lib/loyalty/wallet-retire.ts) and deletes what is past its retention:
 * audit entries, realtime events and push rows (lib/events/retention.ts),
 * webhook deliveries (lib/webhooks.ts), rate-limit windows that ended
 * (lib/api-rate-limit.ts), loyalty and API idempotency keys
 * (lib/loyalty/idempotency.ts, lib/api-v1-idempotency.ts), used-up links,
 * sessions and requests of accounts (lib/account-retention.ts), the booking
 * form's usage statistics (lib/analytics/booking-events-retention.ts) and
 * files of imports (lib/import/job.ts), and gives back the credit of texts
 * nobody ever answered for (lib/sms/credits.ts). A count of null
 * means that table could not be pruned this time; the others still were.
 *
 * Both are safe to call as often as you like.
 */
export async function GET(request: Request) {
  const refusal = cronRefusal(request);
  if (refusal) return refusal;

  const job = new URL(request.url).searchParams.get("job") ?? "push";
  if (job === "push") return answerJob("push", push);
  if (job === "prune") return answerJob("prune", prune);
  return Response.json({ error: "Unknown job" }, { status: 400 });
}

async function push() {
  // None needs what another one does: what it misses it finds in a minute.
  const [sent, waitlist, changeRequests, vouchers, guestMail, guestTexts, webhooks, mail, domains, newsletter, payments, noShows, imports] = await Promise.all([
    // The drains and the waitlists catch their own errors.
    drainPushOutbox(),
    checkWaitlists(),
    attempt("push", "change requests", () => outdateChangeRequests()),
    attempt("push", "vouchers", () => deliverDue()),
    drainGuestMail(),
    drainGuestTexts(),
    drainWebhookOutbox(),
    drainRestaurantMail({ summaries: true }),
    checkDueDomains(),
    drainNewsletter(),
    attempt("push", "payments", () => workOnPayments()),
    attempt("push", "no-shows", () => markNoShows()),
    attempt("push", "imports", () => resumeImports()),
  ]);
  const { broken, ...push } = sent;
  return {
    job: "push",
    ...push,
    ...(broken ? { push: { broken } } : {}),
    webhooks, mail, guestMail, guestTexts, domains, newsletter, waitlist, changeRequests, vouchers, payments, noShows, imports,
  };
}

async function prune() {
  // Before the guests: who unsubscribed is no longer kept for the newsletter.
  const unsubscribes = await attempt("prune", "unsubscribes", () => takeOverUnsubscribes());
  // Guests next: the entry this writes is younger than anything pruned.
  const guestRetention = await attempt("prune", "guest retention", () => guestsPastRetention());
  const events = await pruneEvents();
  const webhooks = await attempt("prune", "webhooks", () => pruneWebhooks());
  return {
    job: "prune",
    ...events,
    unsubscribes,
    guestRetention,
    walletPasses: await attempt("prune", "wallet passes", () => emptyWallets()),
    webhookOutbox: webhooks?.webhookOutbox ?? null,
    webhookDeliveries: webhooks?.webhookDeliveries ?? null,
    rateLimits: await attempt("prune", "rate limits", () => pruneRateLimits()),
    idempotencyKeys: await attempt("prune", "idempotency keys", () => pruneIdempotencyKeys()),
    apiIdempotencyKeys: await attempt("prune", "API idempotency keys", () => pruneApiIdempotencyKeys()),
    accountTokens: await attempt("prune", "account tokens", () => pruneAccountTokens()),
    bookingEvents: await attempt("prune", "booking events", () => pruneBookingEvents()),
    imports: await attempt("prune", "imports", () => pruneImports()),
    waitlist: await attempt("prune", "waitlist", () => pruneWaitlist()),
    vouchers: await attempt("prune", "vouchers", () => forgetOldVouchers()),
    series: await attempt("prune", "series", () => nextOfSeries()),
    unansweredTexts: await attempt("prune", "unanswered texts", () => settleUnansweredTexts()),
  };
}

/** A guest that could not be anonymised is tried again tomorrow, and the run counts as failed. */
async function guestsPastRetention() {
  const report = await runGuestRetention();
  return report.failed > 0 ? { ...report, broken: true as const } : report;
}

async function nextOfSeries() {
  const { created, failed } = await continueSeries();
  for (const one of created) dispatchCreated(one);
  if (failed > 0) throw new Error(`${failed} series could not be continued`);
  return { created: created.length };
}
