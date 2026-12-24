import { type NextRequest } from "next/server";
import { csvFile } from "@/lib/export/csv";
import { apiError } from "@/lib/api-errors";
import type { ImportKind, Mapping } from "@/lib/import/columns";
import { checkImport, findImport } from "@/lib/import/job";
import { readTable } from "@/lib/import/read-file";
import { authorize, notFound } from "@/lib/permissions/authorize";

/**
 * GET /api/admin/import/[id]/problems
 *
 * The rows that are left out as they stand in the file, with the reason in
 * a first column: correct them in Excel and import that file.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  if (row.status !== "uploaded" || !row.file) return apiError("IMPORT_NOT_POSSIBLE");

  const table = readTable(row.file);
  const cells = new Map(table.rows.map((r) => [r.line, r.cells]));
  const { problems } = await checkImport(row, row.kind as ImportKind, row.mapping as Mapping);
  return csvFile("Nicht-importiert.csv", [
    ["Grund", ...table.header],
    ...problems.map((p) => [p.reason, ...table.header.map((_, i) => cells.get(p.line)?.[i] ?? "")]),
  ]);
}
