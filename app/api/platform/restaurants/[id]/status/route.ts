import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  const validStatuses = ["active", "trial", "suspended", "setup"];
  if (!body.status || !validStatuses.includes(body.status)) {
    return Response.json(
      { error: `status must be one of: ${validStatuses.join(", ")}` },
      { status: 400 }
    );
  }

  const [updated] = await db
    .update(restaurants)
    .set({ status: body.status, updatedAt: new Date() })
    .where(eq(restaurants.id, id))
    .returning();

  if (!updated) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  return Response.json(updated);
}
