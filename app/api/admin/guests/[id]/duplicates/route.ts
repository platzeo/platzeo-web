import { type NextRequest } from "next/server";
import { suggestDuplicates } from "@/lib/guests/merge";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "../../_lib/export-data";

/** GET /api/admin/guests/[id]/duplicates: who may be the same person a second time. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const found = isUuid(id) ? await suggestDuplicates(ctx.restaurantId, id) : null;
  return found ? Response.json(found) : notFound("Gast nicht gefunden");
}
