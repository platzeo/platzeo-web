import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceCategories, resourceOpeningHours } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { resourceUpdateSchema, zodFieldErrors } from "@/lib/validations";

const UPDATABLE_FIELDS = [
  "categoryId",
  "name",
  "description",
  "imageUrl",
  "quantity",
  "maxPartySize",
  "minDurationMinutes",
  "maxDurationMinutes",
  "slotIntervalMinutes",
  "minAdvanceHours",
  "maxAdvanceDays",
  "bufferMinutes",
  "priceMode",
  "priceCents",
  "taxRate",
  "cancellationHours",
  "confirmationMode",
  "isOnlineBookable",
  "isActive",
  "useRestaurantHours",
  "sortOrder",
  "posX",
  "posY",
  "rotation",
  "floorShape",
  "floorWidth",
  "floorHeight",
] as const;

// Placement on the floor plan. A body with only these needs floorplan.edit.
const FLOOR_PLAN_FIELDS: ReadonlySet<string> = new Set([
  "posX",
  "posY",
  "rotation",
  "floorShape",
  "floorWidth",
  "floorHeight",
]);

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  const [row] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return notFound("Not found");

  const hours = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);

  return Response.json({ ...row, openingHours: hours });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize(["resources.manage", "floorplan.edit"]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const parsed = resourceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  // The schema fills in defaults for keys that were not sent (description),
  // so only the keys the caller really sent are applied.
  const sent = new Set(Object.keys(body as Record<string, unknown>));
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  const changed: string[] = [];
  for (const k of UPDATABLE_FIELDS) {
    if (!sent.has(k)) continue;
    const v = (parsed.data as Record<string, unknown>)[k];
    if (v !== undefined) {
      updates[k] = v;
      changed.push(k);
    }
  }

  const floorPlanOnly =
    changed.length > 0 && changed.every((k) => FLOOR_PLAN_FIELDS.has(k));
  const denied = await ctx.require(floorPlanOnly ? "floorplan.edit" : "resources.manage");
  if (denied) return denied;

  // The category is stored as a reference, so it must be one of this restaurant.
  if (
    sent.has("categoryId") &&
    !(await belongsToRestaurant(resourceCategories, parsed.data.categoryId, restaurantId))
  ) {
    return Response.json({ error: "Kategorie nicht gefunden" }, { status: 400 });
  }

  const [updated] = await db
    .update(resources)
    .set(updates)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .returning();

  if (!updated) return notFound("Not found");
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  const [deleted] = await db
    .delete(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .returning();

  if (!deleted) return notFound("Not found");
  return Response.json({ success: true });
}
