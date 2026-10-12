import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  resources,
  resourceBlocks,
  resourceBookings,
} from "@/lib/db/schema";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { addDaysStr, isDateStr, todayStr, zonedMidnight } from "@/lib/dates";
import {
  MINUTES_PER_DAY,
  bufferedOverlap,
  checkResourceAdvance,
  instantToMinutes,
  minutesToTime,
  resourceStartMinutes,
  restaurantIsLive,
  slotInstant,
} from "@/lib/availability";
import { loadResourceDay } from "@/lib/resource-hours";
import { isOfferedDuration } from "@/lib/resource-slots";
import { inHouseBlock, loadHouseBlocks } from "@/lib/resource-event-blocks";
import {
  bookingError,
  bookingErrorResponse,
  requestedBookingLang,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { inInactiveCategory } from "@/lib/resource-category";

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; resourceId: string }> },
) {
  const { slug, resourceId } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);
  const sp = request.nextUrl.searchParams;
  const date = sp.get("date");
  const partySizeStr = sp.get("partySize");
  const durationStr = sp.get("durationMinutes");
  // Asked for by the booking page: also the starts after midnight of a
  // window that runs into the next day. They come with `nextDay: true` and
  // every slot carries its instant in `startsAt`. Callers that build the
  // start from the date and "HH:MM" themselves do not get them, because
  // "00:30" on Friday's list means Saturday 00:30.
  const pastMidnight = sp.get("pastMidnight") === "1";

  if (!date || !partySizeStr || !durationStr) {
    // date, partySize and durationMinutes are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, requested ?? "de", undefined, CORS);
  }
  // A real calendar day: "2026-11-31" used to be answered with the slots
  // of 1 December.
  if (!isDateStr(date)) {
    return bookingErrorResponse("INVALID_DATE", 400, requested ?? "de", undefined, CORS);
  }

  const whole = (v: string) => (/^\d{1,5}$/.test(v) ? parseInt(v, 10) : NaN);
  const partySize = whole(partySizeStr);
  const duration = whole(durationStr);
  if (isNaN(partySize) || partySize < 1) {
    return bookingErrorResponse("INVALID_PARTY_SIZE", 400, requested ?? "de", undefined, CORS);
  }
  if (isNaN(duration) || duration < 15) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, requested ?? "de", undefined, CORS);
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de", undefined, CORS);
  }
  const lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);
  if (!restaurantIsLive(restaurant) || !(await loadBookingGate(restaurant)).extras.open) {
    const { error: message, code } = bookingError("BOOKING_DISABLED", lang);
    return Response.json({ slots: [], bookingOpen: false, message, code }, { headers: CORS });
  }

  // An id that is no id names no activity (and would fail in the database).
  if (!UUID.test(resourceId)) {
    return bookingErrorResponse("RESOURCE_NOT_FOUND", 404, lang, undefined, CORS);
  }

  const [resource] = await db
    .select()
    .from(resources)
    .where(
      and(
        eq(resources.id, resourceId),
        eq(resources.restaurantId, restaurant.id),
        eq(resources.isActive, true),
        eq(resources.isOnlineBookable, true),
      ),
    )
    .limit(1);
  if (!resource || (await inInactiveCategory(resource))) {
    return bookingErrorResponse("RESOURCE_NOT_FOUND", 404, lang, undefined, CORS);
  }

  if (partySize > resource.maxPartySize) {
    return bookingErrorResponse(
      "RESOURCE_PARTY_SIZE_TOO_LARGE",
      400,
      lang,
      { max: resource.maxPartySize },
      CORS,
    );
  }
  if (
    duration < resource.minDurationMinutes ||
    duration > resource.maxDurationMinutes
  ) {
    return bookingErrorResponse(
      "RESOURCE_DURATION_OUT_OF_RANGE",
      400,
      lang,
      { min: resource.minDurationMinutes, max: resource.maxDurationMinutes },
      CORS,
    );
  }
  // The same durations the book route accepts.
  if (!isOfferedDuration(resource, duration)) {
    return bookingErrorResponse(
      "RESOURCE_DURATION_NOT_OFFERED",
      400,
      lang,
      { min: resource.minDurationMinutes, step: Math.max(5, resource.slotIntervalMinutes || 30) },
      CORS,
    );
  }

  const now = new Date();
  const today = todayStr();
  const maxDate = addDaysStr(today, resource.maxAdvanceDays);
  if (date < today || date > maxDate) {
    return Response.json({ slots: [] }, { headers: CORS });
  }
  const earliestStartMs = now.getTime() + resource.minAdvanceHours * 3600_000;

  // Opening windows (unwrapped minutes from local midnight); the book route
  // reads the same ones (lib/resource-hours.ts).
  const day = await loadResourceDay(resource, date);
  if (day.closedDay) {
    return Response.json({ slots: [] }, { headers: CORS });
  }
  const windows = day.windows;

  if (windows.length === 0) {
    const { error: message, code } = bookingError("RESOURCE_CLOSED", lang);
    return Response.json({ slots: [], message, code }, { headers: CORS });
  }

  // Existing bookings / blocks on this resource that touch this day or the
  // following morning (slots may run past midnight).
  const dayStart = zonedMidnight(date);
  const dayEnd = zonedMidnight(addDaysStr(date, 2));
  const bufferMs = resource.bufferMinutes * 60_000;

  const existingBookings = await db
    .select({ startsAt: resourceBookings.startsAt, endsAt: resourceBookings.endsAt })
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.resourceId, resource.id),
        sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
        lt(resourceBookings.startsAt, dayEnd),
        gt(resourceBookings.endsAt, new Date(dayStart.getTime() - bufferMs)),
      ),
    );

  const blocks = await db
    .select({ startsAt: resourceBlocks.startsAt, endsAt: resourceBlocks.endsAt })
    .from(resourceBlocks)
    .where(
      and(
        eq(resourceBlocks.resourceId, resource.id),
        lt(resourceBlocks.startsAt, dayEnd),
        gt(resourceBlocks.endsAt, dayStart),
      ),
    );

  // Convert to unwrapped minutes relative to local midnight of `date`.
  type Busy = { start: number; end: number };
  const bookingBusy: Busy[] = existingBookings.map((b) => ({
    start: instantToMinutes(b.startsAt, date),
    end: instantToMinutes(b.endsAt, date),
  }));
  const blockBusy: Busy[] = blocks.map((b) => ({
    start: instantToMinutes(b.startsAt, date),
    end: instantToMinutes(b.endsAt, date),
  }));

  const quantity = Math.max(1, resource.quantity);
  const buffer = resource.bufferMinutes;

  // An event that closes the whole house closes the activities with it
  // (VG-05); `eventBlocked` lets the page say why times are missing.
  const houseBlocks = await loadHouseBlocks(restaurant.id, dayStart, dayEnd);
  let eventBlocked = false;

  const slots: { time: string; available: boolean; startsAt: string; nextDay?: true }[] = [];

  // A booking must end within a window and start on the grid; after 24:00
  // only for the booking page (see `pastMidnight` above).
  for (const m of resourceStartMinutes(windows, duration, resource.slotIntervalMinutes, pastMidnight)) {
    const instant = slotInstant(date, m);
    // Skip slots inside the minimum advance window
    if (instant.getTime() < earliestStartMs) continue;
    // A start after midnight lies on the next calendar day, which may be
    // beyond the booking window: the book route would refuse it.
    if (m >= MINUTES_PER_DAY && checkResourceAdvance(resource, instant, now)) continue;

    const start = m;
    const end = m + duration;
    // Same semantics as resources/book: buffer after both bookings for
    // booking-vs-booking, buffer only on the new booking against blocks.
    const blocked = blockBusy.some((b) =>
      bufferedOverlap(start, end, b.start, b.end, buffer, 0),
    );
    const overlapping = bookingBusy.reduce(
      (n, b) => (bufferedOverlap(start, end, b.start, b.end, buffer, buffer) ? n + 1 : n),
      0,
    );
    const closedForEvent = inHouseBlock(houseBlocks, instant, new Date(instant.getTime() + duration * 60_000));
    if (closedForEvent) eventBlocked = true;
    slots.push({
      time: minutesToTime(m % MINUTES_PER_DAY),
      available: !closedForEvent && !blocked && overlapping < quantity,
      startsAt: instant.toISOString(),
      ...(m >= MINUTES_PER_DAY ? { nextDay: true as const } : {}),
    });
  }

  return Response.json(
    {
      slots,
      durationMinutes: duration,
      ...(eventBlocked ? { eventBlocked: true } : {}),
    },
    { headers: CORS },
  );
}
