import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { change, recordEvent } from "@/lib/events";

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

  const [before] = await db
    .select({ status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);

  const [updated] = await db
    .update(restaurants)
    .set({ status: body.status, updatedAt: new Date() })
    .where(eq(restaurants.id, id))
    .returning();

  if (!updated) {
    return notFound("Restaurant not found");
  }

  await recordEvent(ctx, {
    action: "platform.restaurant.status",
    restaurantId: updated.id,
    organisationId: updated.orgId,
    entity: { type: "restaurant", id: updated.id, label: updated.name },
    ...(updated.status === "suspended"
      ? { summary: `Restaurant gesperrt: ${updated.name}` }
      : before?.status === "suspended"
        ? { summary: `Restaurant entsperrt: ${updated.name}` }
        : {}),
    changes: change("status", before?.status ?? null, updated.status),
    // A lock closes the restaurant for everybody; lifting it opens it again.
    reauthorize: { everyone: true },
  });

  return Response.json(updated);
}
