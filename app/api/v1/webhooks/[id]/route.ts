import { type NextRequest } from "next/server";
import { isV1Id, v1Error, v1Json } from "@/lib/api-v1";
import { deleteV1Webhook } from "@/lib/api-v1-webhooks";
import { authorize } from "@/lib/permissions/authorize";

/** DELETE /api/v1/webhooks/{id}: ends a webhook of this key. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("api.webhooks.manage", { api: true });
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const deleted = isV1Id(id) && (await deleteV1Webhook(ctx, id));
  return deleted ? v1Json({ deleted: true }) : v1Error(404, "NOT_FOUND", "Webhook nicht gefunden");
}
