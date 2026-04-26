import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceOpeningHours } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import {
  resourceOpeningHoursUpdateSchema,
  zodFieldErrors,
} from "@/lib/validations";

async function ensureOwned(id: string, restaurantId: string) {
  const [row] = await db
    .select({ id: resources.id })
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const owned = await ensureOwned(id, restaurantId);
  if (!owned) return Response.json({ error: "Not found" }, { status: 404 });

  const rows = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);

  return Response.json(rows);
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
  const owned = await ensureOwned(id, restaurantId);
  if (!owned) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await request.json();
  const parsed = resourceOpeningHoursUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  // Replace strategy: delete then insert. Small set, simple.
  await db
    .delete(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id));

  if (parsed.data.hours.length > 0) {
    await db.insert(resourceOpeningHours).values(
      parsed.data.hours.map((h) => ({
        resourceId: id,
        dayOfWeek: h.dayOfWeek,
        startTime: h.startTime,
        endTime: h.endTime,
        isActive: h.isActive ?? true,
      })),
    );
  }

  const rows = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);

  return Response.json(rows);
}
