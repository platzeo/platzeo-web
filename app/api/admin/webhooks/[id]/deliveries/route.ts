import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const { id } = await params;

  const [hook] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId)))
    .limit(1);

  if (!hook) return Response.json({ error: "Webhook not found" }, { status: 404 });

  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(200, Math.max(1, Number(limitParam) || 50));

  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, id))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit);

  return Response.json(rows);
}
