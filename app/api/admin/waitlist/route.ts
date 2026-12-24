/** GET /api/admin/waitlist?date=YYYY-MM-DD: who waits for a table that day. */
import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { isDateStr } from "@/lib/dates";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";
import { waitlistOfDay } from "@/lib/waitlist";

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const date = request.nextUrl.searchParams.get("date");
  if (!isDateStr(date)) return apiError("INVALID_PARAMETER", { parameter: "date" });
  if (!canSeeReservationDate(ctx, date)) return Response.json({ enabled: false, entries: [] });
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, ctx.restaurantId)).limit(1);
  if (!restaurant) return notFound("Restaurant nicht gefunden");
  const entries = await waitlistOfDay(restaurant, date);
  // Contact data as on a reservation: only with the right to see guests.
  const contact = ctx.can("guests.read");
  return Response.json({
    enabled: restaurant.waitlistEnabled,
    entries: entries.map((e) => (contact ? e : { ...e, email: null, phone: null })),
  });
}
