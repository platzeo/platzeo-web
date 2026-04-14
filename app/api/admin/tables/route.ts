import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables, areas } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { tableSchema, zodFieldErrors } from "@/lib/validations";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const rows = await db
    .select({
      table: tables,
      area: areas,
    })
    .from(tables)
    .leftJoin(areas, eq(tables.areaId, areas.id))
    .where(eq(tables.restaurantId, restaurantId))
    .orderBy(tables.sortOrder);

  const result = rows.map((r) => ({
    ...r.table,
    area: r.area,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  const parsed = tableSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const data = parsed.data;

  const [table] = await db
    .insert(tables)
    .values({
      restaurantId,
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

  return Response.json(table, { status: 201 });
}
