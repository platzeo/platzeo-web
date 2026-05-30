import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceOpeningHours } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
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

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const [row] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });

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
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();
  const parsed = resourceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of UPDATABLE_FIELDS) {
    const v = (parsed.data as Record<string, unknown>)[k];
    if (v !== undefined) updates[k] = v;
  }

  const [updated] = await db
    .update(resources)
    .set(updates)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .returning();

  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const [deleted] = await db
    .delete(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .returning();

  if (!deleted) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ success: true });
}
