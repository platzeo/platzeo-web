import { drainPushOutbox } from "@/lib/events/push/drain";
import { pruneEvents } from "@/lib/events/retention";
import { safeEqual } from "@/lib/security";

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
 * are past their retention (lib/events/retention.ts).
 *
 * Both are safe to call as often as you like.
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

  const job = new URL(request.url).searchParams.get("job") ?? "push";
  if (job === "prune") {
    return Response.json({ job, ...(await pruneEvents()) });
  }
  if (job !== "push") {
    return Response.json({ error: "Unknown job" }, { status: 400 });
  }
  return Response.json({ job, ...(await drainPushOutbox()) });
}
