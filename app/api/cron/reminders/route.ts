import { runReminderJobs } from "@/lib/reminders";
import { safeEqual } from "@/lib/security";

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
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const authHeader = request.headers.get("authorization") ?? "";
  const presented = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!presented || !safeEqual(presented, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  return Response.json(await runReminderJobs());
}
