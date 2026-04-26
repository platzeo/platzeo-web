import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  resources,
  resourceOpeningHours,
  resourceBlocks,
  resourceBookings,
  shifts,
} from "@/lib/db/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";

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
    return Response.json(
      { error: "date, partySize, durationMinutes required" },
      { status: 400, headers: CORS },
    );
  }

  const partySize = parseInt(partySizeStr, 10);
  const duration = parseInt(durationStr, 10);
  if (
    isNaN(partySize) ||
    partySize < 1 ||
    isNaN(duration) ||
    duration < 15
  ) {
    return Response.json(
      { error: "Invalid parameters" },
      { status: 400, headers: CORS },
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) {
    return Response.json(
      { error: "Restaurant not found" },
      { status: 404, headers: CORS },
    );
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
    return Response.json(
      { error: "Resource not found" },
      { status: 404, headers: CORS },
    );
  }

  if (partySize > resource.maxPartySize) {
    return Response.json(
      { error: `Maximum party size is ${resource.maxPartySize}` },
      { status: 400, headers: CORS },
    );
  }
  if (
    duration < resource.minDurationMinutes ||
    duration > resource.maxDurationMinutes
  ) {
    return Response.json(
      {
        error: `Dauer muss zwischen ${resource.minDurationMinutes} und ${resource.maxDurationMinutes} Minuten liegen`,
      },
      { status: 400, headers: CORS },
    );
  }

  const requestDate = new Date(date + "T00:00:00");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const minDate = new Date(now.getTime() + resource.minAdvanceHours * 3600_000);
  const maxDate = new Date(today.getTime() + resource.maxAdvanceDays * 86400_000);
  if (requestDate < today || requestDate > maxDate) {
    return Response.json({ slots: [] }, { headers: CORS });
  }

  const jsDay = requestDate.getDay();
  const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;

  // Compute opening windows (in minutes from midnight)
  let windows: Window[] = [];
  if (resource.useRestaurantHours) {
    const dayShifts = await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.restaurantId, restaurant.id),
          eq(shifts.dayOfWeek, dayOfWeek),
          eq(shifts.isActive, true),
        ),
      );
    windows = dayShifts.map((s) => {
      const [sh, sm] = s.startTime.split(":").map(Number);
      const [eh, em] = s.endTime.split(":").map(Number);
      return { startMin: sh * 60 + sm, endMin: eh * 60 + em };
    });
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
    windows = dayHours.map((s) => {
      const [sh, sm] = s.startTime.split(":").map(Number);
      const [eh, em] = s.endTime.split(":").map(Number);
      return { startMin: sh * 60 + sm, endMin: eh * 60 + em };
    });
  }
  windows = mergeWindows(windows);

  if (windows.length === 0) {
    return Response.json({ slots: [], message: "Geschlossen" }, { headers: CORS });
  }

  // Existing bookings on this resource that touch this day
  const dayStart = new Date(date + "T00:00:00");
  const dayEnd = new Date(dayStart.getTime() + 86400_000);

  const existingBookings = await db
    .select()
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.resourceId, resource.id),
        sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
        lte(resourceBookings.startsAt, dayEnd),
        gte(resourceBookings.endsAt, dayStart),
      ),
    );

  const blocks = await db
    .select()
    .from(resourceBlocks)
    .where(
      and(
        eq(resourceBlocks.resourceId, resource.id),
        lte(resourceBlocks.startsAt, dayEnd),
        gte(resourceBlocks.endsAt, dayStart),
      ),
    );

  function toMinOfDay(d: Date): { start: number; end: number } {
    return {
      start: Math.max(
        0,
        Math.floor((d.getTime() - dayStart.getTime()) / 60000),
      ),
      end: 0,
    };
  }

  type Busy = { start: number; end: number };
  const bookingBusy: Busy[] = [];
  const blockBusy: Busy[] = [];
  for (const b of existingBookings) {
    const start = Math.max(
      0,
      Math.floor((b.startsAt.getTime() - dayStart.getTime()) / 60000),
    );
    const end = Math.min(
      24 * 60,
      Math.ceil((b.endsAt.getTime() - dayStart.getTime()) / 60000) +
        resource.bufferMinutes,
    );
    bookingBusy.push({ start, end });
  }
  for (const b of blocks) {
    const start = Math.max(
      0,
      Math.floor((b.startsAt.getTime() - dayStart.getTime()) / 60000),
    );
    const end = Math.min(
      24 * 60,
      Math.ceil((b.endsAt.getTime() - dayStart.getTime()) / 60000),
    );
    blockBusy.push({ start, end });
  }
  // satisfy unused-var lint without changing logic
  void toMinOfDay;

  const slotInterval = resource.slotIntervalMinutes;
  const totalDuration = duration + resource.bufferMinutes;
  const quantity = Math.max(1, resource.quantity);

  const todayStr = now.toISOString().split("T")[0];
  const slots: { time: string; available: boolean }[] = [];

  for (const w of windows) {
    const lastStart = w.endMin - duration; // booking must end within window
    for (let m = w.startMin; m <= lastStart; m += slotInterval) {
      const slotH = Math.floor(m / 60) % 24;
      const slotMin = m % 60;
      const slotTime = `${String(slotH).padStart(2, "0")}:${String(slotMin).padStart(2, "0")}`;

      // Skip past slots for today
      if (date === todayStr) {
        const slotDate = new Date(requestDate);
        slotDate.setHours(slotH, slotMin, 0, 0);
        if (slotDate < minDate) continue;
      }

      const start = m;
      const end = m + totalDuration;
      const blocked = blockBusy.some((b) => start < b.end && end > b.start);
      const overlapping = bookingBusy.reduce(
        (n, b) => (start < b.end && end > b.start ? n + 1 : n),
        0,
      );
      slots.push({
        time: slotTime,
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
