import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { generateWebhookSecret } from "@/lib/webhooks";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const { id } = await params;

  const secret = generateWebhookSecret();
  const [updated] = await db
    .update(webhooks)
    .set({ secret, updatedAt: new Date() })
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId)))
    .returning();

  if (!updated) return Response.json({ error: "Webhook not found" }, { status: 404 });

  return Response.json({ id: updated.id, secret });
}
