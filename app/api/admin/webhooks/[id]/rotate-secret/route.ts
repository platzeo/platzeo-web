import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { generateWebhookSecret } from "@/lib/webhooks";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const secret = generateWebhookSecret();
  const [updated] = await db
    .update(webhooks)
    .set({ secret, updatedAt: new Date() })
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return notFound("Webhook not found");

  return Response.json({ id: updated.id, secret });
}
