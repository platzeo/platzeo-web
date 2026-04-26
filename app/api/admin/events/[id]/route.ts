import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import { eventUpdateSchema, zodFieldErrors } from "@/lib/validations";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
    .limit(1);

  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(row);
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

  const parsed = eventUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (data.title !== undefined) updates.title = data.title;
  if (data.slug !== undefined) updates.slug = data.slug;
  if (data.description !== undefined) updates.description = data.description;
  if (data.imageUrl !== undefined) updates.imageUrl = data.imageUrl;
  if (data.startsAt !== undefined) updates.startsAt = new Date(data.startsAt);
  if (data.endsAt !== undefined) updates.endsAt = new Date(data.endsAt);
  if (data.published !== undefined) updates.published = data.published;
  if (data.signupEnabled !== undefined)
    updates.signupEnabled = data.signupEnabled;
  if (data.signupCapacity !== undefined)
    updates.signupCapacity = data.signupCapacity;
  if (data.signupClosesAt !== undefined)
    updates.signupClosesAt = data.signupClosesAt
      ? new Date(data.signupClosesAt)
      : null;
  if (data.signupPriceCents !== undefined)
    updates.signupPriceCents = data.signupPriceCents;
  if (data.blockEnabled !== undefined) updates.blockEnabled = data.blockEnabled;
  if (data.blockWholeHouse !== undefined)
    updates.blockWholeHouse = data.blockWholeHouse;
  if (data.blockedTableIds !== undefined)
    updates.blockedTableIds = data.blockedTableIds;

  if (
    updates.startsAt &&
    updates.endsAt &&
    (updates.endsAt as Date) <= (updates.startsAt as Date)
  ) {
    return Response.json(
      { error: "Endzeit muss nach Startzeit liegen" },
      { status: 400 },
    );
  }

  const [updated] = await db
    .update(events)
    .set(updates)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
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
    .delete(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
    .returning();

  if (!deleted) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ success: true });
}
