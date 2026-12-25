import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { restaurantIsLive } from "@/lib/availability";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { shownSignupDeadline, signupClosesAtOf } from "@/lib/event-signup-deadline";
import { canSell } from "@/lib/tickets/settings";
import { restaurantImagePath } from "@/lib/restaurant-image";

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
  request: NextRequest,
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
      orgId: restaurants.orgId,
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requestedBookingLang(request) ?? "de", undefined, CORS);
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

  const sells = rows.some((r) => r.event.paymentMode === "online") && (await canSell(restaurant.orgId));

  const result = rows.map(({ event, signupCount }) => {
    const online = event.paymentMode === "online" && !!event.signupPriceCents;
    // The deadline, and the start at the latest (V2G-502).
    const closesAt = signupClosesAtOf(event);
    // Why nobody can sign up, so the page can say it instead of showing
    // free seats next to a closed button. Same order as the sign-up route.
    const signupClosedReason: "paused" | "started" | "deadline" | "full" | null = !event.signupEnabled
      ? null
      : !bookingOpen || (online && !sells)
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
      // Only a picture this app serves itself (V2G-604), and of the uploads
      // only this restaurant's own (S2CD-3).
      imageUrl: restaurantImagePath(event.imageUrl, restaurant.id),
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      signupEnabled: event.signupEnabled,
      signupCapacity: event.signupCapacity,
      signupClosesAt: shownSignupDeadline(event),
      signupPriceCents: event.signupPriceCents,
      /** Paid with the sign-up, not at the restaurant. */
      paidOnline: online,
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
