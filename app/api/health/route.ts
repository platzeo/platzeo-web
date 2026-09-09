import { db } from "@/lib/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Liveness + DB reachability probe used by deploy.ps1 after `pm2 reload`.
 * Returns 200 {ok:true} only when a round-trip to Postgres succeeds.
 */
export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch (err) {
    console.error("Health check failed:", err instanceof Error ? err.message : err);
    return Response.json({ ok: false }, { status: 503 });
  }
}
