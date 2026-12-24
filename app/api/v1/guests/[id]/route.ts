import { type NextRequest } from "next/server";
import { isV1Id, v1Error, v1Json } from "@/lib/api-v1";
import { loadV1Guest } from "@/lib/api-v1-guests";
import { authorize } from "@/lib/permissions/authorize";

/** GET /api/v1/guests/{id} */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("api.guests.read", { api: true });
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const guest = isV1Id(id) ? await loadV1Guest(ctx, id) : null;
  return guest ? v1Json(guest) : v1Error(404, "NOT_FOUND", "Gast nicht gefunden");
}
