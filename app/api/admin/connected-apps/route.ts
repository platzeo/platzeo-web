import { authorize } from "@/lib/permissions/authorize";
import { OAUTH_GRANT_IDLE_DAYS, listConnectedApplications } from "@/lib/oauth/grants";
import { mcpUrl } from "@/lib/mcp/config";

/**
 * GET /api/admin/connected-apps
 * The applications that are connected to the active restaurant through
 * OAuth (the WordPress plugin, mostly): name, site, what they may do, since
 * when, last use. Open to whoever may connect applications here; the same
 * people can disconnect one.
 */
export async function GET() {
  const ctx = await authorize("integrations.oauth.authorize");
  if (ctx instanceof Response) return ctx;

  return Response.json(
    {
      applications: await listConnectedApplications(ctx.restaurantId),
      idleDays: OAUTH_GRANT_IDLE_DAYS,
      // Where an AI assistant connects (the page explains how).
      mcpUrl: mcpUrl(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
