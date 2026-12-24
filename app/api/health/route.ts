import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { mailBacklog } from "@/lib/events/mail/backlog";

export const dynamic = "force-dynamic";

/**
 * Liveness + DB reachability probe used by deploy.ps1 after `pm2 reload`.
 * Returns 200 {ok:true} only when a round-trip to Postgres succeeds.
 *
 * `mail` says whether mails to guests and restaurants pile up: `state` is
 * "delayed" when the oldest one has waited ten minutes. It does not change
 * the status code: the app is up, and a deploy must not fail because the
 * mail server is away. A monitor watches the word.
 */
export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, mail: await mailBacklog().catch(() => null) });
  } catch (err) {
    console.error("Health check failed:", err instanceof Error ? err.message : err);
    return Response.json({ ok: false }, { status: 503 });
  }
}
