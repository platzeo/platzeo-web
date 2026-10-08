import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { oauthGrants } from "@/lib/db/schema";
import { endGrant, recordGrantEnded } from "@/lib/oauth/grants";
import { isUuid } from "@/lib/permissions/access";
import { authorize, notFound } from "@/lib/permissions/authorize";

const NOT_FOUND = "Verbindung nicht gefunden";

/**
 * DELETE /api/admin/connected-apps/[id]
 * Disconnect an application: its tokens stop working at once and it cannot
 * get new ones. The application is not told; its next request is refused.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("integrations.oauth.authorize");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(NOT_FOUND);

  // Only a grant of this restaurant; another tenant's id answers the same.
  const [found] = await db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(and(eq(oauthGrants.id, id), eq(oauthGrants.restaurantId, ctx.restaurantId), isNull(oauthGrants.revokedAt)))
    .limit(1);
  if (!found) return notFound(NOT_FOUND);

  const grant = await endGrant(found.id, "disconnected");
  if (!grant) return notFound(NOT_FOUND);
  // The audit entry: who disconnected which application.
  await recordGrantEnded(grant, "disconnected", { by: ctx });

  return Response.json({ success: true, id: grant.id });
}
