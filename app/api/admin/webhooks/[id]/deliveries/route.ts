import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid } from "@/lib/api-errors";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const webhookNotFound = () => apiError("NOT_FOUND", { error: "Diesen Webhook gibt es nicht (mehr)." });
  if (!isUuid(id)) return webhookNotFound();

  const limitParam = request.nextUrl.searchParams.get("limit");
  let limit = DEFAULT_LIMIT;
  if (limitParam !== null && limitParam !== "") {
    if (!/^\d{1,4}$/.test(limitParam) || Number(limitParam) < 1) {
      return apiError("INVALID_PARAMETER", {
        error: `Die Anzahl der Einträge muss eine Zahl zwischen 1 und ${MAX_LIMIT} sein.`,
        parameter: "limit",
      });
    }
    limit = Math.min(MAX_LIMIT, Number(limitParam));
  }

  const [hook] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return webhookNotFound();

  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, hook.id))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit);

  return Response.json(rows);
}
