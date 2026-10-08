import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.restaurants.suspend");
  if (ctx instanceof Response) return ctx;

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
    return notFound("Restaurant not found");
  }

  return Response.json(updated);
}
