import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  resources,
  resourceCategories,
  restaurants,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { bookingErrorResponse } from "@/lib/booking-errors";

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
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const [restaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de", undefined, CORS);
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

  return Response.json(
    {
      categories: cats,
      resources: items.map((r) => ({
        id: r.id,
        categoryId: r.categoryId,
        name: r.name,
        description: r.description,
        imageUrl: r.imageUrl,
        maxPartySize: r.maxPartySize,
        minDurationMinutes: r.minDurationMinutes,
        maxDurationMinutes: r.maxDurationMinutes,
        slotIntervalMinutes: r.slotIntervalMinutes,
        minAdvanceHours: r.minAdvanceHours,
        maxAdvanceDays: r.maxAdvanceDays,
        priceMode: r.priceMode,
        priceCents: r.priceCents,
        cancellationHours: r.cancellationHours,
        confirmationMode: r.confirmationMode,
      })),
    },
    { headers: CORS },
  );
}
