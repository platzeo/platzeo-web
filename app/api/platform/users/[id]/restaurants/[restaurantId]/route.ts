import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { userRestaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; restaurantId: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id, restaurantId } = await params;

  const [deleted] = await db
    .delete(userRestaurants)
    .where(
      and(
        eq(userRestaurants.userId, id),
        eq(userRestaurants.restaurantId, restaurantId)
      )
    )
    .returning();

  if (!deleted) {
    return Response.json({ error: "Assignment not found" }, { status: 404 });
  }

  return Response.json({ success: true });
}
