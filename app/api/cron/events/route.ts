import { pruneAccountTokens } from "@/lib/account-retention";
import { pruneBookingEvents } from "@/lib/analytics/booking-events-retention";
import { pruneRateLimits } from "@/lib/api-rate-limit";
import { drainRestaurantMail } from "@/lib/events/mail/drain";
import { drainGuestMail } from "@/lib/events/mail/guest-drain";
import { drainPushOutbox } from "@/lib/events/push/drain";
import { pruneEvents } from "@/lib/events/retention";
import { runGuestRetention } from "@/lib/guests/retention";
import { safeEqual } from "@/lib/security";
import { pruneIdempotencyKeys } from "@/lib/loyalty/idempotency";
import { drainWebhookOutbox, pruneWebhooks } from "@/lib/webhooks";

/**
 * GET /api/cron/events[?job=push|prune]
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>`.
 *
 * push (default, every minute): sends what is left in the push outbox. Each
 * server process already drains right after a change; this is the net under
 * it (a process that died, a notification that has to be retried).
 *
 * prune (nightly): deletes audit entries, realtime events and push rows that
 * are past their retention (lib/events/retention.ts), and anonymises guests
 * 36 months after their last visit or booking (lib/guests/retention.ts).
 *
 * Both are safe to call as often as you like.
 */
async function eventsJob(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!presented || !safeEqual(presented, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const job = new URL(request.url).searchParams.get("job") ?? "push";
  if (job === "prune") {
    // Guests first: the entry this writes is younger than anything pruned.
    const guestRetention = await runGuestRetention();
    return Response.json({ job, ...(await pruneEvents()), guestRetention });
  }
  if (job !== "push") {
    return Response.json({ error: "Unknown job" }, { status: 400 });
  }
  return Response.json({ job, ...(await drainPushOutbox()) });
}

/**
 * The route: the two jobs of the event pipeline above, plus what else has to
 * happen on the same two cron lines. Nothing here runs unless the job above
 * accepted the request (the secret, a known job name).
 *
 * push, every minute: also sends the customer webhooks that are due
 * (`webhooks` in the answer). The first attempt of a delivery is made by the
 * process that handled the change; the retries of a failed one are sent from
 * here, which is what lets them survive a restart (lib/webhooks.ts).
 * And the mails to restaurants about what guests did online (`mail` in the
 * answer): what the process could not send right away, what has to be
 * retried, and in the morning the summary of the day for the restaurants
 * that asked for one (lib/events/mail/drain.ts).
 * And the mails to guests (`guestMail` in the answer), in the same way
 * (lib/events/mail/guest-drain.ts). The three run next to each other: a
 * webhook receiver that is slow holds up no mail.
 *
 * prune, nightly: also deletes settled webhook deliveries and the webhook
 * delivery log past their retention (lib/webhooks.ts), rate-limit windows
 * that have ended (lib/api-rate-limit.ts) and loyalty idempotency keys older
 * than a day (lib/loyalty/idempotency.ts), and the links, sessions and
 * requests of accounts that were used up or ran out more than 30 days ago
 * (lib/account-retention.ts), and the booking form's usage statistics
 * older than 13 months (lib/analytics/booking-events-retention.ts). A count
 * of null means that table could not be pruned this time; the others still
 * were.
 */
export async function GET(request: Request) {
  const answer = await eventsJob(request);
  if (answer.status !== 200) return answer;
  const report = (await answer.json()) as Record<string, unknown>;

  if (report.job === "prune") {
    const webhooks = await attempt("webhooks", () => pruneWebhooks());
    return Response.json({
      ...report,
      webhookOutbox: webhooks?.webhookOutbox ?? null,
      webhookDeliveries: webhooks?.webhookDeliveries ?? null,
      rateLimits: await attempt("rate limits", () => pruneRateLimits()),
      idempotencyKeys: await attempt("idempotency keys", () => pruneIdempotencyKeys()),
      accountTokens: await attempt("account tokens", () => pruneAccountTokens()),
      bookingEvents: await attempt("booking events", () => pruneBookingEvents()),
    });
  }
  // The drains catch their own errors.
  const [guestMail, webhooks, mail] = await Promise.all([
    drainGuestMail(),
    drainWebhookOutbox(),
    drainRestaurantMail({ summaries: true }),
  ]);
  return Response.json({ ...report, webhooks, mail, guestMail });
}

/** The result, or null and a log line when it failed. */
async function attempt<T>(what: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    console.error(`[cron/events] could not prune ${what}:`, err);
    return null;
  }
}
