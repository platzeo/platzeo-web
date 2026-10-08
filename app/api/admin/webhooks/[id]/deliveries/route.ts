import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const [hook] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return notFound("Webhook not found");

  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(200, Math.max(1, Number(limitParam) || 50));

  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, hook.id))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit);

  return Response.json(rows);
}
