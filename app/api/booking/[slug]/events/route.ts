import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { restaurantIsLive } from "@/lib/availability";
import { bookingErrorResponse } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";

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
    .select({
      id: restaurants.id,
      bookingPageActive: restaurants.bookingPageActive,
      maxPartySize: restaurants.maxPartySize,
      status: restaurants.status,
      overPlanLimit: restaurants.overPlanLimit,
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de", undefined, CORS);
  }

  const now = new Date();
  // A restaurant that is not set up yet shows nothing.
  if (!restaurantIsLive(restaurant)) {
    return Response.json({ events: [], bookingOpen: false }, { headers: CORS });
  }
  // Events stay visible while online booking is paused (also by a platform
  // lock); signing up is closed.
  const bookingOpen = (await loadBookingGate(restaurant, now)).extras.open;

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
    // Why nobody can sign up, so the page can say it instead of showing
    // free seats next to a closed button. Same order as the sign-up route.
    const signupClosedReason: "paused" | "started" | "deadline" | "full" | null = !event.signupEnabled
      ? null
      : !bookingOpen
        ? "paused"
        : closesAt <= now
          ? event.startsAt <= now
            ? "started"
            : "deadline"
          : event.signupCapacity != null && signupCount >= event.signupCapacity
            ? "full"
            : null;
    const signupOpen = event.signupEnabled && signupClosedReason === null;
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
      signupClosedReason,
      seatsRemaining:
        event.signupEnabled && event.signupCapacity != null
          ? Math.max(0, event.signupCapacity - signupCount)
          : null,
    };
  });

  // One sign-up is one party, as large as the restaurant takes online: the
  // sign-up route refuses more, so the form must not offer more.
  return Response.json(
    { events: result, bookingOpen, maxPartySize: restaurant.maxPartySize },
    { headers: CORS },
  );
}
