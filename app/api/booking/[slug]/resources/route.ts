import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  resources,
  resourceCategories,
  restaurants,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { restaurantIsLive } from "@/lib/availability";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { canSell } from "@/lib/tickets/settings";
import { restaurantImagePath } from "@/lib/restaurant-image";

const CORS = { "Access-Control-Allow-Origin": "*" };

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const [restaurant] = await db
    .select({
      id: restaurants.id,
      bookingPageActive: restaurants.bookingPageActive,
      status: restaurants.status,
      overPlanLimit: restaurants.overPlanLimit,
      orgId: restaurants.orgId,
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requestedBookingLang(request) ?? "de", undefined, CORS);
  }

  // While online booking is paused nothing is offered for booking, so the
  // activities section does not render and the guest sees the one panel
  // with the phone number, not a calendar without slots.
  if (!restaurantIsLive(restaurant) || !(await loadBookingGate(restaurant)).extras.open) {
    return Response.json(
      { categories: [], resources: [], bookingOpen: false },
      { headers: CORS },
    );
  }

  const [cats, items] = await Promise.all([
    db
      .select()
      .from(resourceCategories)
      .where(
        and(
          eq(resourceCategories.restaurantId, restaurant.id),
          eq(resourceCategories.isActive, true),
        ),
      )
      .orderBy(resourceCategories.sortOrder, resourceCategories.name),
    db
      .select()
      .from(resources)
      .where(
        and(
          eq(resources.restaurantId, restaurant.id),
          eq(resources.isActive, true),
          eq(resources.isOnlineBookable, true),
        ),
      )
      .orderBy(resources.sortOrder, resources.name),
  ]);

  // An activity in a category that is switched off is not offered.
  const activeCategoryIds = new Set(cats.map((c) => c.id));
  const inUse = items.filter((r) => !r.categoryId || activeCategoryIds.has(r.categoryId));
  const paidOnline = (r: (typeof items)[number]) => r.paymentMode === "online" && r.priceMode !== "free" && r.priceCents > 0;
  // What cannot be paid right now cannot be booked.
  const sells = inUse.some(paidOnline) && (await canSell(restaurant.orgId));
  const offered = inUse.filter((r) => sells || !paidOnline(r));

  return Response.json(
    {
      // What the page shows of a category, not the row.
      categories: cats.map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description,
        icon: c.icon,
        sortOrder: c.sortOrder,
      })),
      resources: offered.map((r) => ({
        id: r.id,
        categoryId: r.categoryId,
        name: r.name,
        description: r.description,
        // Only a picture this app serves itself (V2G-604), and of the
        // uploads only this restaurant's own (S2CD-3).
        imageUrl: restaurantImagePath(r.imageUrl, restaurant.id),
        maxPartySize: r.maxPartySize,
        minDurationMinutes: r.minDurationMinutes,
        maxDurationMinutes: r.maxDurationMinutes,
        slotIntervalMinutes: r.slotIntervalMinutes,
        minAdvanceHours: r.minAdvanceHours,
        maxAdvanceDays: r.maxAdvanceDays,
        priceMode: r.priceMode,
        priceCents: r.priceCents,
        cancellationHours: r.cancellationHours,
        paidOnline: paidOnline(r),
        confirmationMode: r.confirmationMode,
      })),
      bookingOpen: true,
    },
    { headers: CORS },
  );
}
