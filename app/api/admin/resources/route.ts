import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { smallestPrice } from "@/lib/tickets/activity";
import { refuseOnline } from "@/lib/tickets/settings";
import { resources, resourceBookings, resourceCategories } from "@/lib/db/schema";
import { and, eq, gt, inArray } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { resourceSchema } from "@/lib/validations";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { recordEvent, initial } from "@/lib/events";
import { hoursChanges } from "@/lib/events/hours";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { parseHours, replaceHours, type HoursInput } from "./_lib/hours";
import { floorDay } from "@/lib/resource-day";

type FloorStatus = "free" | "reserved" | "occupied" | "maintenance";

export async function GET() {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const rows = await db
    .select()
    .from(resources)
    .where(eq(resources.restaurantId, restaurantId))
    .orderBy(resources.sortOrder, resources.name);

  // Derive a live floor-plan status (free/reserved/occupied) from active and
  // upcoming bookings, so web + staff render the same dot without client drift.
  // "Later today" is the restaurant's day, not the day of the zone the server
  // runs in, and it runs on past midnight until the morning: a booking at
  // 00:30 tonight belongs to this evening (AR-09).
  const now = new Date();
  const { end: endOfToday } = floorDay(now);

  const liveBookings = await db
    .select({
      resourceId: resourceBookings.resourceId,
      startsAt: resourceBookings.startsAt,
      endsAt: resourceBookings.endsAt,
    })
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.restaurantId, restaurantId),
        inArray(resourceBookings.status, ["confirmed", "pending"]),
        gt(resourceBookings.endsAt, now),
      ),
    );

  const activeNow = new Map<string, number>();
  const laterToday = new Map<string, number>();
  // Open and confirmed bookings that are not over: what deleting the
  // activity would cancel.
  const coming = new Map<string, number>();
  for (const b of liveBookings) {
    coming.set(b.resourceId, (coming.get(b.resourceId) ?? 0) + 1);
    const starts = new Date(b.startsAt);
    const ends = new Date(b.endsAt);
    if (starts <= now && now < ends) {
      activeNow.set(b.resourceId, (activeNow.get(b.resourceId) ?? 0) + 1);
    } else if (starts > now && starts < endOfToday) {
      laterToday.set(b.resourceId, (laterToday.get(b.resourceId) ?? 0) + 1);
    }
  }

  const withStatus = rows.map((r) => {
    let floorStatus: FloorStatus;
    if (!r.isActive) {
      floorStatus = "maintenance";
    } else {
      const active = activeNow.get(r.id) ?? 0;
      const upcoming = laterToday.get(r.id) ?? 0;
      if (active >= Math.max(1, r.quantity)) floorStatus = "occupied";
      else if (active > 0 || upcoming > 0) floorStatus = "reserved";
      else floorStatus = "free";
    }
    return { ...r, floorStatus, comingBookings: coming.get(r.id) ?? 0 };
  });

  return Response.json(withStatus);
}

/**
 * Creates an activity. `hours` (optional) are its own opening hours; they
 * are saved together with the activity or not at all.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { hours: hoursInput, ...fields } = body;
  const parsed = resourceSchema.safeParse(fields);
  if (!parsed.success) return validationError(parsed.error);
  // An upload of this restaurant or a picture the app ships, nobody else's.
  if (!mayStorePicture(parsed.data.imageUrl, restaurantId)) {
    return validationError({ imageUrl: FOREIGN_IMAGE_MESSAGE });
  }

  let hours: HoursInput[] | null = null;
  if (hoursInput !== undefined) {
    const result = parseHours(hoursInput);
    if (result instanceof Response) return result;
    hours = result;
  }

  const data = parsed.data;
  // The category is stored as a reference, so it must be one of this restaurant.
  if (!(await belongsToRestaurant(resourceCategories, data.categoryId, restaurantId))) {
    return validationError({ categoryId: "Diese Kategorie gibt es nicht mehr." });
  }

  const refused = await refuseOnline(restaurantId, {
    paymentMode: data.paymentMode,
    cents: smallestPrice({ priceMode: data.priceMode ?? "free", priceCents: data.priceCents ?? 0, minDurationMinutes: data.minDurationMinutes ?? 60 }),
    priceField: "priceCents",
  });
  if (refused) return refused;

  let created: typeof resources.$inferSelect;
  try {
    created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(resources)
        .values({
          restaurantId,
          categoryId: data.categoryId ?? null,
          name: data.name,
          description: data.description ?? "",
          imageUrl: data.imageUrl ?? null,
          quantity: data.quantity ?? 1,
          maxPartySize: data.maxPartySize ?? 4,
          minDurationMinutes: data.minDurationMinutes ?? 60,
          maxDurationMinutes: data.maxDurationMinutes ?? 180,
          slotIntervalMinutes: data.slotIntervalMinutes ?? 30,
          minAdvanceHours: data.minAdvanceHours ?? 0,
          maxAdvanceDays: data.maxAdvanceDays ?? 60,
          bufferMinutes: data.bufferMinutes ?? 0,
          priceMode: data.priceMode ?? "free",
          priceCents: data.priceCents ?? 0,
          taxRate: data.taxRate ?? 19,
          cancellationHours: data.cancellationHours ?? 24,
          paymentMode: data.paymentMode ?? "on_site",
          payWithinHours: data.payWithinHours ?? 24,
          confirmationMode: data.confirmationMode ?? "instant",
          isOnlineBookable: data.isOnlineBookable ?? true,
          isActive: data.isActive ?? true,
          useRestaurantHours: data.useRestaurantHours ?? true,
          sortOrder: data.sortOrder ?? 0,
        })
        .returning();
      if (hours) await replaceHours(tx, row.id, hours);
      return row;
    });
  } catch (err) {
    console.error("creating a resource failed", err);
    return apiError("INTERNAL_ERROR");
  }

  await recordEvent(ctx, {
    action: "resource.created",
    entity: { type: "resource", id: created.id, label: created.name },
    changes: initial(created, ["quantity", "maxPartySize", "priceMode", "priceCents"]),
  });
  if (hours && hours.length > 0) {
    await recordEvent(ctx, {
      action: "resource.hours.updated",
      entity: { type: "resource", id: created.id, label: created.name },
      changes: hoursChanges([], hours),
    });
  }

  return Response.json(created, { status: 201 });
}
