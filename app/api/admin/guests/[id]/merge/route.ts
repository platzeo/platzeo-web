import { type NextRequest } from "next/server";
import { apiError, readJson } from "@/lib/api-errors";
import { mergeGuests } from "@/lib/guests/merge";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "../../_lib/export-data";

/**
 * POST /api/admin/guests/[id]/merge { otherId }
 *
 * The guest `[id]` stays and takes over everything of `otherId`, whose
 * record goes (lib/guests/merge.ts, which also writes the activity log).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const otherId = (body as { otherId?: unknown } | null)?.otherId;
  if (typeof otherId !== "string") return apiError("MISSING_PARAMETER");
  const merged = isUuid(id) && isUuid(otherId) ? await mergeGuests(ctx, id, otherId) : null;
  return merged ? Response.json(merged) : notFound("Gast nicht gefunden");
}
