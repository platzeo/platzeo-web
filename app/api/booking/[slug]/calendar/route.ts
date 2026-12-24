/**
 * GET /api/booking/<slug>/calendar?id=…&date=…&time=…&partySize=…: the
 * calendar entry for the last screen of the booking form.
 *
 * It writes down what the guest just sent and looks nothing up but the
 * restaurant, so it tells nobody whether such a reservation exists. The
 * entry in the confirmation mail has the same UID and the manage link, and
 * replaces this one.
 */
import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { isUuid } from "@/lib/api-errors";
import { turnoverMinutesFor } from "@/lib/availability";
import { bookingErrorResponse, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { calendarFile } from "@/lib/calendar-file";
import { calendarResponse } from "@/lib/calendar-file/response";
import { isDateStr } from "@/lib/dates";
import { formatRestaurantAddress } from "@/lib/restaurant-address";

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  const query = request.nextUrl.searchParams;
  const id = query.get("id");
  const date = query.get("date");
  const time = query.get("time") ?? "";
  const partySize = Number(query.get("partySize"));
  if (!isUuid(id) || !isDateStr(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isInteger(partySize) || partySize < 1 || partySize > 999) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, requested ?? "de");
  }
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  return calendarResponse(
    calendarFile(
      {
        id,
        sequence: 0,
        date,
        time,
        durationMinutes: turnoverMinutesFor(restaurant, partySize),
        partySize,
        restaurantName: restaurant.name,
        address: formatRestaurantAddress(restaurant.address, restaurant.city),
        phone: restaurant.phone,
        lang: requested ?? resolveBookingLang(restaurant.bookingLanguage),
      },
      "PUBLISH",
    ),
  );
}
