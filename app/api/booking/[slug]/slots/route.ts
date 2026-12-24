import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { isDateStr } from "@/lib/dates";
import {
  NOT_BOOKABLE_CODES,
  checkDateBookable,
  checkPartySize,
  closedDayParams,
  isRequestMode,
  notBookableParams,
  restaurantAcceptsBookings,
  sameDayBookingClosed,
  turnoverMinutesFor,
} from "@/lib/availability";
import {
  bookingError,
  bookingErrorResponse,
  requestedBookingLang,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { loadBookingDays } from "@/lib/booking-days";
import { bookingDaysFilter } from "@/lib/guest-change/token";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);
  const searchParams = request.nextUrl.searchParams;
  const date = searchParams.get("date");
  const partySizeStr = searchParams.get("partySize");

  if (!date || !partySizeStr) {
    // date and partySize query parameters are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, requested ?? "de");
  }
  // A real calendar day: "2026-10-32" has the right shape and no weekday.
  if (!isDateStr(date)) {
    return bookingErrorResponse("INVALID_DATE", 400, requested ?? "de");
  }

  const partySize = /^\d{1,4}$/.test(partySizeStr) ? parseInt(partySizeStr, 10) : NaN;
  if (isNaN(partySize) || partySize < 1) {
    return bookingErrorResponse("INVALID_PARTY_SIZE", 400, requested ?? "de");
  }

  // Fetch restaurant
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  }
  const lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  // `group=1`: a party above the online maximum asks for its start times.
  // The restaurant decides about it, so none of them is taken.
  const group = searchParams.get("group") === "1" && partySize > restaurant.maxPartySize;
  const house = group ? { ...restaurant, maxPartySize: partySize } : restaurant;

  // Validate party size
  const partyReason = checkPartySize(house, partySize);
  if (partyReason) {
    return bookingErrorResponse(
      NOT_BOOKABLE_CODES[partyReason],
      400,
      lang,
      notBookableParams(partyReason, restaurant),
    );
  }

  const now = new Date();

  const gate = await loadBookingGate(restaurant, now);
  const closedReason = restaurantAcceptsBookings(restaurant, gate.table);
  if (closedReason) {
    // Not an error response (200 + empty list); `message` is shown to the
    // guest, `code` lets the client re-translate it.
    const { error: message, code } = bookingError(NOT_BOOKABLE_CODES[closedReason], lang);
    return Response.json({ slots: [], bookingOpen: false, message, code });
  }

  // Validate date range (restaurant timezone)
  const dateReason = checkDateBookable(restaurant, date, now);
  if (dateReason === "date_past") {
    return bookingErrorResponse("DATE_IN_PAST", 400, lang);
  }
  if (dateReason === "too_far_ahead") {
    return bookingErrorResponse("TOO_FAR_AHEAD", 400, lang, {
      days: restaurant.maxAdvanceDays,
    });
  }

  // Nothing on offer is no error: 200, an empty list and the reason.
  const nothing = (...reason: Parameters<typeof bookingError>) => {
    const { error: message, code, params: details } = bookingError(...reason);
    return Response.json({ slots: [], message, code, ...(details ? { params: details } : {}) });
  };

  if (sameDayBookingClosed(restaurant, date, now)) {
    return nothing("SAME_DAY_CLOSED", lang, notBookableParams("same_day_closed", restaurant));
  }

  const days = await loadBookingDays(house, date, date, {
    now,
    ...(await bookingDaysFilter(restaurant, searchParams)),
  });
  const day = days.hours(date);
  if (day.shifts.length === 0) return nothing("RESTAURANT_CLOSED", lang, closedDayParams(day));
  if (!group && !days.hasTablesFor(partySize)) return nothing("NO_TABLES_FOR_PARTY_SIZE", lang);

  // What the page tells the guest: a restaurant that answers every booking
  // by hand takes a request too, whatever the size of the party (the
  // availability of /api/v1 says the same).
  const asRequest = isRequestMode(restaurant, partySize) || restaurant.confirmationMode === "request";
  const slots = days.slots(date, partySize).map((s) => ({
    time: s.time,
    available: group || s.available,
    requestMode: asRequest,
  }));

  return Response.json({ slots, durationMinutes: turnoverMinutesFor(restaurant, partySize) });
}
