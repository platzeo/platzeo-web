import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceBookings, resourceCategories } from "@/lib/db/schema";
import { and, eq, gt, inArray } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { resourceSchema, zodFieldErrors } from "@/lib/validations";
import { recordEvent, initial } from "@/lib/events";
import { dateStrInTz, zonedDayRange } from "@/lib/dates";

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
  // "Later today" ends at the restaurant's midnight, not at the midnight of
  // the zone the server runs in.
  const now = new Date();
  const { end: endOfToday } = zonedDayRange(dateStrInTz(now));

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
  for (const b of liveBookings) {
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
    return { ...r, floorStatus };
  });

  return Response.json(withStatus);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await request.json();
  const parsed = resourceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;
  // The category is stored as a reference, so it must be one of this restaurant.
  if (!(await belongsToRestaurant(resourceCategories, data.categoryId, restaurantId))) {
    return Response.json({ error: "Kategorie nicht gefunden" }, { status: 400 });
  }

  const [created] = await db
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
      confirmationMode: data.confirmationMode ?? "instant",
      isOnlineBookable: data.isOnlineBookable ?? true,
      isActive: data.isActive ?? true,
      useRestaurantHours: data.useRestaurantHours ?? true,
      sortOrder: data.sortOrder ?? 0,
    })
    .returning();

  await recordEvent(ctx, {
    action: "resource.created",
    entity: { type: "resource", id: created.id, label: created.name },
    changes: initial(created, ["quantity", "maxPartySize", "priceMode", "priceCents"]),
  });

  return Response.json(created, { status: 201 });
}
