import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { dataImports } from "@/lib/db/schema";
import { apiError, readJson } from "@/lib/api-errors";
import { IMPORT_FIELDS, mappingFor, mappingProblem, type ImportField } from "@/lib/import/columns";
import { checkImport, findImport } from "@/lib/import/job";
import { authorize, notFound } from "@/lib/permissions/authorize";

const body = z.object({
  kind: z.enum(["guests", "reservations"]),
  mapping: z.array(z.enum(Object.keys(IMPORT_FIELDS) as [ImportField, ...ImportField[]]).nullable()).max(300),
  dateOrder: z.enum(["dmy", "mdy"]).nullable().default(null),
});

/** The page shows this many rows of a list; the download has all of them. */
const SHOWN = 300;

/**
 * POST /api/admin/import/[id]/check { kind, mapping, dateOrder? }
 *
 * What the import would do with these columns, in numbers, and every row
 * that is left out with its reason. Keeps the columns for the start.
 * `openDate` in the answer is a date like 03/04/2027 that the file does not
 * explain: the page asks and checks again with `dateOrder`.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  if (row.status !== "uploaded" || !row.file) return apiError("IMPORT_NOT_POSSIBLE");

  const json = await readJson(request);
  if (json instanceof Response) return json;
  const parsed = body.safeParse(json);
  if (!parsed.success) return apiError("IMPORT_COLUMNS_MISSING");
  const { kind, dateOrder } = parsed.data;
  if (kind === "reservations") {
    const refused = await ctx.require("reservations.create");
    if (refused) return refused;
  }
  const mapping = mappingFor(kind, [], parsed.data.mapping);
  const problem = mappingProblem(kind, mapping);
  if (problem) return apiError("IMPORT_COLUMNS_MISSING", { error: problem });

  await db.update(dataImports).set({ kind, mapping, dateOrder }).where(eq(dataImports.id, row.id));
  const check = await checkImport({ ...row, dateOrder }, kind, mapping);
  return Response.json({
    ...check,
    problems: check.problems.slice(0, SHOWN),
    problemCount: check.problems.length,
    withoutTable: check.withoutTable.slice(0, SHOWN),
    possibleDuplicates: check.possibleDuplicates.slice(0, SHOWN),
  });
}
