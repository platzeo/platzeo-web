import { type NextRequest } from "next/server";
import { restaurantInScope } from "@/lib/account";
import { apiError } from "@/lib/api-errors";
import { removeCustomDomain } from "@/lib/custom-domain";
import { authorize } from "@/lib/permissions/authorize";

/**
 * DELETE /api/platform/restaurants/[id]/custom-domain
 *
 * Takes the own domain from a restaurant, also from an archived one, whose
 * settings nobody can change: its owner may want the name for another
 * restaurant. For the organisation's owner and the platform, like archiving.
 */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["org.restaurants.create", "platform.restaurants.manage"]);
  if (ctx instanceof Response) return ctx;
  const restaurant = await restaurantInScope(ctx, (await params).id);
  if (!restaurant) return apiError("NOT_FOUND", { error: "Restaurant nicht gefunden" });
  await removeCustomDomain(ctx, restaurant.id);
  return Response.json({ customDomain: null });
}
