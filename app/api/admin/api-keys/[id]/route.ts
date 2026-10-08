import { db } from "@/lib/db";
import { apiKeys } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { recordEvent } from "@/lib/events";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("apikeys.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound("API-Schlüssel nicht gefunden");

  const [updated] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.restaurantId, ctx.restaurantId)))
    .returning({ id: apiKeys.id, name: apiKeys.name });

  if (!updated) {
    return notFound("API-Schlüssel nicht gefunden");
  }

  await recordEvent(ctx, {
    action: "apikey.revoked",
    entity: { type: "api_key", id: updated.id, label: updated.name },
  });

  return Response.json({ success: true, id: updated.id });
}
