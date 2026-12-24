import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dataImports } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { mappingFor, recognise } from "@/lib/import/columns";
import { describeImport, listImports } from "@/lib/import/job";
import { MAX_ROWS, readTable, UnreadableFile, type Table } from "@/lib/import/read-file";
import { authorize } from "@/lib/permissions/authorize";

/** A little below what the proxy lets through (lib/body-limit.ts). */
const MAX_BYTES = 9 * 1024 * 1024;

/** GET /api/admin/import: the imports of the last days, for undoing them. */
export async function GET() {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  return Response.json(await listImports(ctx.restaurantId));
}

/**
 * POST /api/admin/import (multipart, field `file`)
 *
 * Reads the file and answers what its columns seem to be. Nothing is
 * imported yet: the file waits for the check and the start, and replaces one
 * this restaurant uploaded before and did not import.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;

  const limited = await rateLimitDb(`import:${ctx.user.id}`, 40, 60 * 60 * 1000);
  if (!limited.ok) return apiError("RATE_LIMITED");

  const file = (await request.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return apiError("UPLOAD_REFUSED", { error: "Bitte wählen Sie eine Datei aus." });
  if (file.size > MAX_BYTES) return apiError("UPLOAD_REFUSED", { error: "Die Datei ist zu groß (höchstens 9 MB)." });

  const bytes = Buffer.from(await file.arrayBuffer());
  let table: Table;
  try {
    table = readTable(bytes);
  } catch (err) {
    if (!(err instanceof UnreadableFile)) throw err;
    return apiError("IMPORT_FILE_UNREADABLE", {
      ...(err.message === "too many rows"
        ? { error: `Die Datei hat mehr als ${MAX_ROWS.toLocaleString("de-DE")} Zeilen. Bitte teilen Sie sie auf.` }
        : err.message === "no rows"
          ? { error: "Die Datei hat keine Zeilen unter den Spaltennamen." }
          : err.line
            ? {
                error: `In Zeile ${err.line} beginnt ein Anführungszeichen ("), das nicht geschlossen wird. Bitte entfernen Sie es und laden Sie die Datei erneut hoch.`,
              }
            : {}),
    });
  }

  const { kind, mapping, preset } = recognise(table.header);
  const row = await db.transaction(async (tx) => {
    await tx
      .delete(dataImports)
      .where(and(eq(dataImports.restaurantId, ctx.restaurantId), eq(dataImports.status, "uploaded")));
    const [created] = await tx
      .insert(dataImports)
      .values({
        restaurantId: ctx.restaurantId,
        createdBy: ctx.user.id,
        kind,
        mapping,
        file: bytes,
        fileName: file.name.slice(0, 200) || "Datei",
      })
      .returning();
    return created;
  });

  return Response.json(
    {
      ...describeImport(row),
      preset,
      rows: table.rows.length,
      columns: table.header.map((name, i) => ({
        name,
        sample: table.rows.find((r) => r.cells[i])?.cells[i].slice(0, 80) ?? "",
      })),
      // What the columns mean for either kind, so the page can switch.
      mappings: {
        guests: mappingFor("guests", table.header),
        reservations: mappingFor("reservations", table.header),
      },
    },
    { status: 201 },
  );
}
