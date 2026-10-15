import { type NextRequest } from "next/server";
import { restaurantInScope } from "@/lib/account";
import { apiError } from "@/lib/api-errors";
import { BILLING_PAGE_PATH } from "@/lib/billing/urls";
import { change, recordEvent } from "@/lib/events";
import { restoreRestaurant } from "@/lib/organisation/archive";
import { causeOf } from "@/lib/billing/status-log";
import { authorize } from "@/lib/permissions/authorize";

const NOT_FOUND = "Restaurant nicht gefunden";

/**
 * POST /api/platform/restaurants/[id]/restore
 * Bring an archived restaurant back with the status it had. It takes a place
 * in the plan again, so the plan must have one free (409
 * RESTAURANT_LIMIT_REACHED otherwise). Its booking page keeps the switch it
 * had: a page that was online is online again.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["org.restaurants.create", "platform.restaurants.manage"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  // A restaurant of another organisation is "not there", like an unknown id.
  const inScope = await restaurantInScope(ctx, id);
  if (!inScope) return apiError("NOT_FOUND", { error: NOT_FOUND });

  const result = await restoreRestaurant(inScope.id, {
    cause: causeOf(ctx),
    inTransaction: async (tx, restaurant) => {
      await recordEvent(
        ctx,
        {
          action: "organisation.restaurant.restored",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: { type: "restaurant", id: restaurant.id, label: restaurant.name },
          changes: change("status", "archived", restaurant.status),
          reauthorize: { everyone: true },
        },
        tx,
      );
    },
  });

  if (!result.ok) {
    if (result.reason === "not_found") return apiError("NOT_FOUND", { error: NOT_FOUND });
    if (result.reason !== "limit") return apiError("RESTAURANT_NOT_ARCHIVED");
    return apiError("RESTAURANT_LIMIT_REACHED", {
      error: `${result.message} Archivieren Sie zuerst ein anderes Restaurant, oder wechseln Sie den Tarif.`,
      limit: result.limit,
      plan: result.planName,
      billingUrl: BILLING_PAGE_PATH,
    });
  }

  return Response.json({
    id: result.restaurant.id,
    name: result.restaurant.name,
    status: result.restaurant.status,
    bookingPageActive: result.restaurant.bookingPageActive,
  });
}
