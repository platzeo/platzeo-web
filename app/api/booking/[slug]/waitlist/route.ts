/** POST /api/booking/<slug>/waitlist: a guest waits for a table on a full day (lib/waitlist). */
import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { hasNulByte } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import {
  NOT_BOOKABLE_CODES,
  checkDateBookable,
  checkPartySize,
  closedDayParams,
  notBookableParams,
  restaurantAcceptsBookings,
} from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { loadBookingDays } from "@/lib/booking-days";
import {
  bookingErrorResponse,
  bookingFieldErrors,
  requestedBookingLang,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { callUs, noShowRule } from "@/lib/no-shows";
import { clientIp } from "@/lib/security";
import { waitlistJoinSchema } from "@/lib/validations";
import { joinWaitlist } from "@/lib/waitlist";
import { inWindow } from "@/lib/waitlist/rules";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  const limit = await rateLimitDb(`waitlist:ip:${clientIp(request)}`, 5, 60_000);
  if (!limit.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, { "Retry-After": String(limit.retryAfter) });
  }
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  const houseLang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, houseLang);
  }
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, houseLang);
  const parsed = waitlistJoinSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, houseLang, undefined, undefined, bookingFieldErrors(parsed.error, houseLang));
  }
  const input = parsed.data;
  const formLang = input.lang ?? requested ?? null;
  const lang = formLang ?? houseLang;

  const now = new Date();
  if (!restaurant.waitlistEnabled) return bookingErrorResponse("WAITLIST_DISABLED", 403, lang);
  const gate = await loadBookingGate(restaurant, now);
  if (restaurantAcceptsBookings(restaurant, gate.table)) return bookingErrorResponse("BOOKING_DISABLED", 403, lang);
  const reason = checkPartySize(restaurant, input.partySize) ?? checkDateBookable(restaurant, input.date, now);
  if (reason) return bookingErrorResponse(NOT_BOOKABLE_CODES[reason], 400, lang, notBookableParams(reason, restaurant));

  if ((await noShowRule(restaurant, { email: input.email, phone: input.phone ?? null })) === "block") return callUs(restaurant, lang);

  // Only for a time the restaurant is open, and only while nothing is free then.
  const days = await loadBookingDays(restaurant, input.date, input.date, { now });
  const day = days.hours(input.date);
  if (day.shifts.length === 0) return bookingErrorResponse("RESTAURANT_CLOSED", 400, lang, closedDayParams(day));
  const wanted = inWindow(days.slots(input.date, input.partySize), input);
  if (wanted.length === 0) return bookingErrorResponse("OUTSIDE_OPENING_HOURS", 400, lang);
  if (wanted.some((s) => s.available)) return bookingErrorResponse("WAITLIST_TABLE_FREE", 409, lang);

  await joinWaitlist(
    restaurant,
    {
      date: input.date,
      timeFrom: input.timeFrom,
      timeTo: input.timeTo,
      partySize: input.partySize,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email.trim().toLowerCase(),
      phone: input.phone ?? "",
      lang: formLang,
      reviewNotice: input.reviewNotice,
    },
    now,
  );
  // The same answer for an address that is on the list already.
  return Response.json({ status: "waiting" }, { status: 201 });
}
