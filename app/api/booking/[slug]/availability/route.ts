import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  NOT_BOOKABLE_CODES,
  bookableDateRange,
  checkPartySize,
  notBookableParams,
  restaurantAcceptsBookings,
} from "@/lib/availability";
import { bookingError, bookingErrorResponse, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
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
  const yearStr = searchParams.get("year");
  const monthStr = searchParams.get("month"); // 1-based
  const partySizeStr = searchParams.get("partySize");

  if (!yearStr || !monthStr || !partySizeStr) {
    // year, month and partySize query parameters are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, requested ?? "de");
  }

  const whole = (v: string) => (/^\d{1,4}$/.test(v) ? parseInt(v, 10) : NaN);
  const year = whole(yearStr);
  const month = whole(monthStr); // 1-based
  const partySize = whole(partySizeStr);

  if (isNaN(year) || year < 2000 || isNaN(month) || month < 1 || month > 12) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, requested ?? "de");
  }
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

  // `group=1`: as in the slots route.
  const group = searchParams.get("group") === "1" && partySize > restaurant.maxPartySize;
  const house = group ? { ...restaurant, maxPartySize: partySize } : restaurant;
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
  if (restaurantAcceptsBookings(restaurant, gate.table)) {
    // 200 with an empty list keeps older clients working; `bookingOpen`
    // tells the booking form to show the "not bookable online" panel. Why
    // booking is closed is never part of a guest-facing response.
    const { error: message, code } = bookingError("BOOKING_DISABLED", lang);
    return Response.json({ availableDays: [], bookingOpen: false, message, code });
  }

  // Date range for the month
  const firstOfMonth = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastOfMonth = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  const days = await loadBookingDays(house, firstOfMonth, lastOfMonth, {
    now,
    ...(await bookingDaysFilter(restaurant, searchParams)),
  });
  if (!group && !days.hasTablesFor(partySize)) return Response.json({ availableDays: [], fullDays: [] });

  const { today, maxDate } = bookableDateRange(restaurant, now);
  const availableDays: string[] = [];
  // Open, but every time that could still be booked is taken.
  const fullDays: string[] = [];
  // Closed on a public holiday: the calendar says which one.
  const closedHolidays: { date: string; holiday: string }[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    // Skip past dates and dates beyond max advance
    if (dateStr < today || dateStr > maxDate) continue;

    const { shifts: dayShifts, exception } = days.hours(dateStr);
    if (dayShifts.length === 0) {
      if (exception?.holiday) closedHolidays.push({ date: dateStr, holiday: exception.holiday });
      continue;
    }

    const slots = days.slots(dateStr, partySize);
    if (slots.some((s) => group || s.available)) availableDays.push(dateStr);
    else if (slots.length > 0) fullDays.push(dateStr);
  }

  return Response.json({ availableDays, fullDays, closedHolidays });
}
