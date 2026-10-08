import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resourceBookings, resources, guests } from "@/lib/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

export async function GET(request: NextRequest) {
  const ctx = await authorize("resources.bookings.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const fromParam = request.nextUrl.searchParams.get("from");
  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = Math.min(200, Math.max(1, parseInt(limitParam ?? "50", 10) || 50));
  const from = fromParam ? new Date(fromParam) : null;

  const conds = [eq(resourceBookings.restaurantId, restaurantId)];
  if (from && !isNaN(from.getTime())) {
    conds.push(gte(resourceBookings.startsAt, from));
  }

  const rows = await db
    .select({
      booking: resourceBookings,
      resource: resources,
      guest: guests,
    })
    .from(resourceBookings)
    .leftJoin(resources, eq(resourceBookings.resourceId, resources.id))
    .leftJoin(guests, eq(resourceBookings.guestId, guests.id))
    .where(and(...conds))
    .orderBy(sql`${resourceBookings.startsAt} desc`)
    .limit(limit);

  return Response.json(
    rows.map((r) => ({ ...r.booking, resource: r.resource, guest: r.guest })),
  );
}
