import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { mappingProblem, type ImportKind, type Mapping } from "@/lib/import/columns";
import { describeImport, findImport, startImport } from "@/lib/import/job";
import { readTable } from "@/lib/import/read-file";
import { authorize, notFound } from "@/lib/permissions/authorize";

/**
 * POST /api/admin/import/[id]/start
 *
 * Imports with the columns of the last check. Answers at once (202); GET
 * /api/admin/import/[id] says how far it is. The entry in the activity log
 * comes with the numbers when it is through (lib/import/job.ts).
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  const kind = row.kind as ImportKind;
  if (kind === "reservations") {
    const refused = await ctx.require("reservations.create");
    if (refused) return refused;
  }
  if (!row.file) return apiError("IMPORT_NOT_POSSIBLE");
  const problem = mappingProblem(kind, row.mapping as Mapping);
  if (problem) return apiError("IMPORT_COLUMNS_MISSING", { error: problem });

  if (!(await startImport(row, readTable(row.file).rows.length))) return apiError("IMPORT_NOT_POSSIBLE");
  return Response.json(describeImport((await findImport(ctx.restaurantId, row.id))!), { status: 202 });
}
