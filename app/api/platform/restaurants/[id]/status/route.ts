import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { change, recordEvent } from "@/lib/events";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.restaurants.suspend");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: "Restaurant nicht gefunden" });
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const validStatuses = ["active", "trial", "suspended", "setup"] as const;
  const status = validStatuses.find((s) => s === body.status);
  if (!status) {
    return validationError({
      status: `Bitte wählen Sie einen gültigen Status (${validStatuses.join(", ")}).`,
    });
  }

  const [before] = await db
    .select({ status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);
  // Leaving the archive takes a place in the plan again; that is what
  // POST /api/platform/restaurants/[id]/restore checks.
  if (before?.status === "archived") return apiError("RESTAURANT_IS_ARCHIVED");

  const [updated] = await db
    .update(restaurants)
    .set({ status, updatedAt: new Date() })
    .where(eq(restaurants.id, id))
    .returning();

  if (!updated) return apiError("NOT_FOUND", { error: "Restaurant nicht gefunden" });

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
