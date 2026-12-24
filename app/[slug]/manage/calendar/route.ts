/**
 * GET /<slug>/manage/calendar?token=…: the calendar entry of the reservation
 * behind a manage link, as it is now. Linked from the mails and the manage
 * page for calendars without a page of their own (Apple).
 */
import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { calendarFile } from "@/lib/calendar-file";
import { calendarResponse } from "@/lib/calendar-file/response";
import { reservationOfToken } from "@/lib/guest-change/token";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { manageLinkExpired, manageUrl, reservationStart } from "@/lib/manage-links";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { clientIp } from "@/lib/security";

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lang = requestedBookingLang(request) ?? "de";
  const token = request.nextUrl.searchParams.get("token");
  if (!token || token.length > 512) return bookingErrorResponse("TOKEN_REQUIRED", 400, lang);
  const limit = await rateLimitDb(`manage:get:${clientIp(request)}`, 30, 60_000);
  if (!limit.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(limit.retryAfter) });
  }
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  const reservation = restaurant ? await reservationOfToken(token, restaurant.id) : null;
  if (!restaurant || !reservation) return bookingErrorResponse("TOKEN_INVALID", 404, lang);
  if (manageLinkExpired(reservationStart(reservation))) return bookingErrorResponse("TOKEN_EXPIRED", 410, lang);

  return calendarResponse(
    calendarFile(
      {
        id: reservation.id,
        sequence: reservation.revision,
        date: reservation.date,
        time: reservation.time,
        durationMinutes: reservation.durationMinutes,
        partySize: reservation.partySize,
        restaurantName: restaurant.name,
        address: formatRestaurantAddress(restaurant.address, restaurant.city),
        phone: restaurant.phone,
        manageUrl: withGuestLang(manageUrl(slug, "reservation", token), reservation),
        lang: guestLangOf(reservation, restaurant.bookingLanguage),
      },
      reservation.status === "cancelled" ? "CANCEL" : "PUBLISH",
    ),
  );
}
