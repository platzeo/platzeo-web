import { cronHealth, monitorRefusal } from "@/lib/cron";

export const dynamic = "force-dynamic";

/**
 * GET /api/health/jobs
 *
 * For our monitoring, with `Authorization: Bearer <MONITOR_SECRET>`. Answers 503
 * when a cron job is late, a queue is stuck or grows, or the database does
 * not answer; `problems` says which. The rules are in lib/cron.ts.
 *
 * Not part of /api/health: a deploy asks that one, and must not fail because
 * the mail server is away.
 */
export async function GET(request: Request) {
  const refusal = monitorRefusal(request);
  if (refusal) return refusal;
  try {
    const health = await cronHealth();
    return Response.json(health, { status: health.ok ? 200 : 503 });
  } catch (err) {
    console.error("Job health check failed:", err);
    return Response.json({ ok: false, problems: ["database"] }, { status: 503 });
  }
}
