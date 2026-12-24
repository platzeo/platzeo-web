import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { areas, tables } from "@/lib/db/schema";
import { initial, recordEvent } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { MAX_SEVERAL_TABLES, severalTableNames, tableNameKey } from "@/lib/table-name";
import { eq } from "drizzle-orm";

const severalSchema = z.object({
  count: z.number().int().min(1).max(MAX_SEVERAL_TABLES),
  seats: z.number().int().min(1).max(50),
  /** The number of the first table. */
  firstNumber: z.number().int().min(0).max(9999),
  /** What stands before the number: "Tisch ". */
  prefix: z.string().max(40).default(""),
  areaId: z.string().uuid().nullable().optional(),
});

/** POST: "8 tables for 4, from number 12 on, in the garden". All of them or none. */
export async function POST(request: NextRequest) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = severalSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { count, seats, firstNumber, prefix, areaId } = parsed.data;
  if (!(await belongsToRestaurant(areas, areaId, ctx.restaurantId))) {
    return validationError({ areaId: "Bereich nicht gefunden" });
  }

  const existing = await db
    .select({ name: tables.name, sortOrder: tables.sortOrder })
    .from(tables)
    .where(eq(tables.restaurantId, ctx.restaurantId));
  const names = severalTableNames(prefix, firstNumber, count);
  const used = new Set(existing.map((t) => tableNameKey(t.name)));
  const taken = names.filter((name) => used.has(tableNameKey(name)));
  if (taken.length > 0) {
    return apiError("NAME_TAKEN", {
      error: `Diese Tische gibt es schon: ${taken.join(", ")}. Bitte wählen Sie eine andere erste Nummer.`,
    });
  }

  const order = Math.max(0, ...existing.map((t) => t.sortOrder));
  const created = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(tables)
      .values(
        names.map((name, i) => ({
          restaurantId: ctx.restaurantId,
          areaId: areaId ?? null,
          name,
          minCapacity: 1,
          maxCapacity: seats,
          sortOrder: Math.min(order + i + 1, 32_767),
        })),
      )
      .returning();
    for (const [i, table] of rows.entries()) {
      await recordEvent(
        ctx,
        {
          action: "table.created",
          entity: { type: "table", id: table.id, label: table.name },
          changes: initial(table, ["minCapacity", "maxCapacity"]),
          // The open clients load the tables once, not once for each.
          ...(i < rows.length - 1 ? { realtime: false as const } : {}),
        },
        tx,
      );
    }
    return rows;
  });
  return Response.json(created, { status: 201 });
}
