import { type NextRequest } from "next/server";
import { isRestaurantClosedOn } from "@/lib/closures";
import { db } from "@/lib/db";
import {
  restaurants,
  resources,
  resourceOpeningHours,
  resourceBlocks,
  resourceBookings,
  shifts,
} from "@/lib/db/schema";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { addDaysStr, todayStr, zonedMidnight } from "@/lib/dates";
import {
  MINUTES_PER_DAY,
  bufferedOverlap,
  getShiftsForDate,
  instantToMinutes,
  minutesToTime,
  shiftDayOfWeek,
  slotInstant,
  timeToMinutes,
} from "@/lib/availability";
import {
  bookingError,
  bookingErrorResponse,
  resolveBookingLang,
} from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";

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

interface Window {
  startMin: number;
  endMin: number;
}

function mergeWindows(input: Window[]): Window[] {
  if (input.length === 0) return [];
  const sorted = [...input].sort((a, b) => a.startMin - b.startMin);
  const out: Window[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const cur = sorted[i];
    if (cur.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, cur.endMin);
    } else {
      out.push(cur);
    }
  }
  return out;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; resourceId: string }> },
) {
  const { slug, resourceId } = await params;
  const sp = request.nextUrl.searchParams;
  const date = sp.get("date");
  const partySizeStr = sp.get("partySize");
  const durationStr = sp.get("durationMinutes");

  if (!date || !partySizeStr || !durationStr) {
    // date, partySize and durationMinutes are required
    return bookingErrorResponse("MISSING_PARAMETERS", 400, "de", undefined, CORS);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return bookingErrorResponse("INVALID_DATE", 400, "de", undefined, CORS);
  }

  const partySize = parseInt(partySizeStr, 10);
  const duration = parseInt(durationStr, 10);
  if (isNaN(partySize) || partySize < 1) {
    return bookingErrorResponse("INVALID_PARTY_SIZE", 400, "de", undefined, CORS);
  }
  if (isNaN(duration) || duration < 15) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, "de", undefined, CORS);
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de", undefined, CORS);
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);
  if (!(await loadBookingGate(restaurant)).extras.open) {
    const { error: message, code } = bookingError("BOOKING_DISABLED", lang);
    return Response.json({ slots: [], bookingOpen: false, message, code }, { headers: CORS });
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
  if (!resource) {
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

  const now = new Date();
  const today = todayStr();
  const maxDate = addDaysStr(today, resource.maxAdvanceDays);
  if (date < today || date > maxDate) {
    return Response.json({ slots: [] }, { headers: CORS });
  }
  const earliestStartMs = now.getTime() + resource.minAdvanceHours * 3600_000;

  const dayOfWeek = shiftDayOfWeek(date);

  // Compute opening windows (unwrapped minutes from local midnight)
  let windows: Window[] = [];
  if (resource.useRestaurantHours) {
    // Follows the restaurant's hours, so also the days it has closed.
    if (await isRestaurantClosedOn(restaurant.id, date)) {
      return Response.json({ slots: [] }, { headers: CORS });
    }
    const dayShifts = getShiftsForDate(
      await db
        .select()
        .from(shifts)
        .where(
          and(
            eq(shifts.restaurantId, restaurant.id),
            eq(shifts.dayOfWeek, dayOfWeek),
            eq(shifts.isActive, true),
          ),
        ),
      date,
    );
    windows = dayShifts.map((s) => ({
      startMin: timeToMinutes(s.startTime),
      endMin: timeToMinutes(s.endTime),
    }));
  } else {
    const dayHours = await db
      .select()
      .from(resourceOpeningHours)
      .where(
        and(
          eq(resourceOpeningHours.resourceId, resource.id),
          eq(resourceOpeningHours.dayOfWeek, dayOfWeek),
          eq(resourceOpeningHours.isActive, true),
        ),
      );
    windows = dayHours.map((s) => ({
      startMin: timeToMinutes(s.startTime),
      endMin: timeToMinutes(s.endTime),
    }));
  }
  windows = mergeWindows(windows);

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

  const slotInterval = Math.max(5, resource.slotIntervalMinutes || 30);
  const quantity = Math.max(1, resource.quantity);
  const buffer = resource.bufferMinutes;

  const slots: { time: string; available: boolean }[] = [];
  const seen = new Set<number>();

  for (const w of windows) {
    // Booking must end within the window; start times are clamped to the
    // calendar day (see generateSlotMinutes in lib/availability).
    const lastStart = Math.min(w.endMin - duration, MINUTES_PER_DAY - 1);
    for (let m = w.startMin; m <= lastStart; m += slotInterval) {
      if (seen.has(m)) continue;
      seen.add(m);

      // Skip slots inside the minimum advance window
      if (slotInstant(date, m).getTime() < earliestStartMs) continue;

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
      slots.push({
        time: minutesToTime(m),
        available: !blocked && overlapping < quantity,
      });
    }
  }

  return Response.json(
    {
      slots,
      durationMinutes: duration,
    },
    { headers: CORS },
  );
}
