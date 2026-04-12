import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const field of ["name", "plan", "billingEmail"] as const) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  const [updated] = await db
    .update(organisations)
    .set(updates)
    .where(eq(organisations.id, id))
    .returning();

  if (!updated) {
    return Response.json({ error: "Organisation not found" }, { status: 404 });
  }

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  // Check if org has restaurants
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(restaurants)
    .where(eq(restaurants.orgId, id));

  if (count > 0) {
    return Response.json(
      { error: "Organisation hat noch Restaurants zugewiesen. Bitte zuerst alle Restaurants entfernen." },
      { status: 409 }
    );
  }

  const [deleted] = await db
    .delete(organisations)
    .where(eq(organisations.id, id))
    .returning();

  if (!deleted) {
    return Response.json({ error: "Organisation not found" }, { status: 404 });
  }

  return Response.json({ success: true });
}
