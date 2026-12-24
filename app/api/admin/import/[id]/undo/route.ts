import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { describeImport, findImport, startUndo } from "@/lib/import/job";
import { authorize, notFound } from "@/lib/permissions/authorize";

/**
 * POST /api/admin/import/[id]/undo
 *
 * Takes an import back, up to seven days later, except what was changed
 * since. A job like the import (202).
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  if (row.kind === "reservations") {
    const refused = await ctx.require("reservations.create");
    if (refused) return refused;
  }
  if (!describeImport(row).undoUntil || !(await startUndo(row))) return apiError("IMPORT_NOT_POSSIBLE");
  await recordEvent(ctx, { action: "guest.import_undone", entity: { type: "import", id: row.id } });
  return Response.json(describeImport((await findImport(ctx.restaurantId, row.id))!), { status: 202 });
}
