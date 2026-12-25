import { pruneAccountTokens } from "@/lib/account-retention";
import { pruneBookingEvents } from "@/lib/analytics/booking-events-retention";
import { pruneRateLimits } from "@/lib/api-rate-limit";
import { pruneApiIdempotencyKeys } from "@/lib/api-v1-idempotency";
import { cronRefusal, runCronJob } from "@/lib/cron";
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
 *    somebody who waits (lib/waitlist). First, so its mails leave at once.
 *  - `payments`: what is left to ask of Stripe for guests' payments: holds
 *    whose 15 minutes are over, refunds, cards to remove (lib/payments/work.ts).
 *  - An import whose process is gone goes on (lib/import/job.ts).
 *  - `noShows`: reservations nobody came for (lib/no-shows.ts).
 * All but the first run next to each other: a webhook receiver that is slow
 * or a long import holds up no mail.
 *
 * prune (nightly): asks the newsletter services who unsubscribed there
 * (lib/integrations/unsubscribes.ts), makes the next dates of reservations that
 * repeat (lib/series), anonymises guests 36 months after their last visit or
 * booking (lib/guests/retention.ts) and deletes what is past its retention:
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
  if (job === "push") return Response.json(await runCronJob("push", push));
  if (job === "prune") {
    return Response.json(await runCronJob("prune", prune, (report) => !Object.values(report).includes(null)));
  }
  return Response.json({ error: "Unknown job" }, { status: 400 });
}

async function push() {
  const report = await drainPushOutbox();
  // The drains catch their own errors.
  const waitlist = await checkWaitlists();
  await attempt("change requests", () => outdateChangeRequests());
  await attempt("vouchers", () => deliverDue());
  const [guestMail, guestTexts, webhooks, mail, domains, newsletter, payments, noShows] = await Promise.all([
    drainGuestMail(),
    drainGuestTexts(),
    drainWebhookOutbox(),
    drainRestaurantMail({ summaries: true }),
    checkDueDomains(),
    drainNewsletter(),
    workOnPayments().catch((err: unknown) => {
      console.error("[cron/events] could not work on payments:", err);
      return null;
    }),
    attempt("no-shows", () => markNoShows()),
    attempt("imports", () => resumeImports()),
  ]);
  return { job: "push", ...report, webhooks, mail, guestMail, guestTexts, domains, newsletter, waitlist, payments, noShows };
}

async function prune() {
  // Before the guests: who unsubscribed is no longer kept for the newsletter.
  const unsubscribes = await attempt("unsubscribes", () => takeOverUnsubscribes());
  // Guests next: the entry this writes is younger than anything pruned.
  const guestRetention = await runGuestRetention();
  const events = await pruneEvents();
  const webhooks = await attempt("webhooks", () => pruneWebhooks());
  return {
    job: "prune",
    ...events,
    unsubscribes,
    guestRetention,
    webhookOutbox: webhooks?.webhookOutbox ?? null,
    webhookDeliveries: webhooks?.webhookDeliveries ?? null,
    rateLimits: await attempt("rate limits", () => pruneRateLimits()),
    idempotencyKeys: await attempt("idempotency keys", () => pruneIdempotencyKeys()),
    apiIdempotencyKeys: await attempt("API idempotency keys", () => pruneApiIdempotencyKeys()),
    accountTokens: await attempt("account tokens", () => pruneAccountTokens()),
    bookingEvents: await attempt("booking events", () => pruneBookingEvents()),
    imports: await attempt("imports", () => pruneImports()),
    waitlist: await attempt("waitlist", () => pruneWaitlist()),
    vouchers: await attempt("vouchers", () => forgetOldVouchers()),
    series: await attempt("series", () => nextOfSeries()),
    unansweredTexts: await attempt("unanswered texts", () => settleUnansweredTexts()),
  };
}

async function nextOfSeries() {
  const { created, failed } = await continueSeries();
  for (const one of created) dispatchCreated(one);
  if (failed > 0) throw new Error(`${failed} series could not be continued`);
  return { created: created.length };
}

/** The result, or null and a log line when it failed. */
async function attempt<T>(what: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    console.error(`[cron/events] ${what} failed:`, err);
    return null;
  }
}
