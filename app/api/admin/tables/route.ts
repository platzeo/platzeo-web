import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables, areas, tags } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { tableSchema, zodFieldErrors } from "@/lib/validations";
import { recordEvent, initial } from "@/lib/events";
import { tableNameTakenResponse } from "@/lib/table-name";
import { tableNameTaken } from "@/lib/table-name-check";

export async function GET() {
  const ctx = await authorize("tables.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select({
      table: tables,
      area: areas,
    })
    .from(tables)
    // The area is joined only when it is the caller's own, so a foreign area
    // id that got stored on a table never brings that area's row along.
    .leftJoin(
      areas,
      and(eq(tables.areaId, areas.id), eq(areas.restaurantId, ctx.restaurantId))
    )
    .where(eq(tables.restaurantId, ctx.restaurantId))
    .orderBy(tables.sortOrder);

  const result = rows.map((r) => ({
    ...r.table,
    area: r.area,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const body = await request.json();

  const parsed = tableSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const data = parsed.data;

  // A second table with a name that exists already is refused: nobody could
  // tell the two apart on the plan, in a list or in a confirmation.
  if (await tableNameTaken(ctx.restaurantId, data.name)) {
    return tableNameTakenResponse(data.name);
  }

  // Ids that get stored as references must be the caller's own.
  if (!(await belongsToRestaurant(areas, data.areaId, ctx.restaurantId))) {
    return Response.json(
      { error: "Bereich nicht gefunden", errors: { areaId: "Bereich nicht gefunden" } },
      { status: 400 }
    );
  }
  if (!(await belongsToRestaurant(tags, data.tags, ctx.restaurantId))) {
    return Response.json(
      { error: "Tag nicht gefunden", errors: { tags: "Tag nicht gefunden" } },
      { status: 400 }
    );
  }
  if (!(await belongsToRestaurant(tables, data.combinableWith, ctx.restaurantId))) {
    return Response.json(
      { error: "Tisch nicht gefunden", errors: { combinableWith: "Tisch nicht gefunden" } },
      { status: 400 }
    );
  }

  const [table] = await db
    .insert(tables)
    .values({
      restaurantId: ctx.restaurantId,
      name: data.name,
      areaId: data.areaId || null,
      minCapacity: data.minCapacity,
      maxCapacity: data.maxCapacity,
      isOnlineBookable: data.isOnlineBookable ?? true,
      isCombinable: data.isCombinable ?? false,
      status: data.status || "free",
      tags: data.tags || [],
      sortOrder: data.sortOrder ?? 0,
      posX: data.posX ?? null,
      posY: data.posY ?? null,
      rotation: data.rotation ?? 0,
      shape: data.shape ?? "rect",
      size: data.size ?? "md",
      floorWidth: data.floorWidth ?? null,
      floorHeight: data.floorHeight ?? null,
      seatLayout: data.seatLayout ?? null,
      combinableWith: data.combinableWith ?? [],
      combiSeatsLost: data.combiSeatsLost ?? {},
    })
    .returning();

  await recordEvent(ctx, {
    action: "table.created",
    entity: { type: "table", id: table.id, label: table.name },
    changes: initial(table, ["minCapacity", "maxCapacity"]),
  });

  return Response.json(table, { status: 201 });
}
