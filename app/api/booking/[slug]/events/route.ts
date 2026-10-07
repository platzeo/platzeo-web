import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { bookingErrorResponse } from "@/lib/booking-errors";

const CORS = { "Access-Control-Allow-Origin": "*" };

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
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

  const now = new Date();

  const rows = await db
    .select({
      event: events,
      signupCount: sql<number>`COALESCE(SUM(${eventSignups.partySize}), 0)::int`,
    })
    .from(events)
    .leftJoin(
      eventSignups,
      and(
        eq(eventSignups.eventId, events.id),
        sql`${eventSignups.status} != 'cancelled'`,
      ),
    )
    .where(
      and(
        eq(events.restaurantId, restaurant.id),
        eq(events.published, true),
        gte(events.endsAt, now),
      ),
    )
    .groupBy(events.id)
    .orderBy(events.startsAt);

  const result = rows.map(({ event, signupCount }) => {
    const closesAt = event.signupClosesAt ?? event.startsAt;
    const signupOpen =
      event.signupEnabled &&
      closesAt > now &&
      (event.signupCapacity == null || signupCount < event.signupCapacity);
    return {
      id: event.id,
      slug: event.slug,
      title: event.title,
      description: event.description,
      imageUrl: event.imageUrl,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      signupEnabled: event.signupEnabled,
      signupCapacity: event.signupCapacity,
      signupClosesAt: event.signupClosesAt,
      signupPriceCents: event.signupPriceCents,
      signupCount,
      signupOpen,
      seatsRemaining:
        event.signupEnabled && event.signupCapacity != null
          ? Math.max(0, event.signupCapacity - signupCount)
          : null,
    };
  });

  return Response.json({ events: result }, { headers: CORS });
}
