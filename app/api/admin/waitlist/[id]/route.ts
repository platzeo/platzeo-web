/** DELETE /api/admin/waitlist/<id>: take somebody off the waitlist. */
import { isUuid } from "@/lib/api-errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { removeEntry } from "@/lib/waitlist";

const GONE = "Dieser Eintrag steht nicht mehr auf der Warteliste.";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("reservations.update");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id) || !(await removeEntry(ctx.restaurantId, id, ctx))) return notFound(GONE);
  return Response.json({ ok: true });
}
