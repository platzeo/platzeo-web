import { cronRefusal, runCronJob } from "@/lib/cron";
import { runReminderJobs } from "@/lib/reminders";

/**
 * GET /api/cron/reminders
 *
 * Authenticated with `Authorization: Bearer <CRON_SECRET>` and nothing else.
 * The secret is not accepted in the query string: a URL ends up in access
 * logs, in the process list and in the mail cron sends about a failed run.
 *
 * What it does, in which order and when a mail goes out: lib/reminders.ts.
 */
export async function GET(request: Request) {
  const refusal = cronRefusal(request);
  if (refusal) return refusal;
  return Response.json(await runCronJob("reminders", () => runReminderJobs()));
}
