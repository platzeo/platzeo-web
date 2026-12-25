import { and, eq } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations } from "@/lib/db/schema";
import { isDateStr } from "@/lib/dates";
import { isUuid, listReachableRestaurants } from "@/lib/permissions/access";
import { authorize } from "@/lib/permissions/authorize";
import { writeSelection } from "@/lib/permissions/selection";

/**
 * GET /admin/open?r=<restaurant>&reservation=<id> | &date=<day> | &event=<id>
 *                               | &activity=<id> | &voucher=<id> | &settings=notifications
 *
 * Where the links in the mails to a restaurant lead (lib/events/mail). A
 * person can work in several restaurants and the admin shows one at a time,
 * so the link names its restaurant: it becomes the active one, as if the
 * person had picked it in the switcher, and then the page opens.
 *
 * Nothing is granted here. The restaurant must be one the person can open
 * anyway; otherwise, and for anything unknown, the dashboard opens. Every
 * page behind the redirect checks access itself.
 */
function to(path: string): Response {
  // Relative: behind the reverse proxy the request's own origin is internal.
  return new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;

  const ctx = await authorize("self");
  if (ctx instanceof Response) {
    const back = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    return to(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }

  const restaurantId = query.get("r");
  if (!isUuid(restaurantId)) return to("/admin/dashboard");
  const reachable = await listReachableRestaurants(ctx.user);
  if (!reachable.some((r) => r.id === restaurantId)) return to("/admin/dashboard");
  await writeSelection(ctx.user.id, restaurantId);

  const reservationId = query.get("reservation");
  if (isUuid(reservationId)) {
    // The day is read here, so the link still fits after the reservation moved.
    const [row] = await db
      .select({ date: reservations.date })
      .from(reservations)
      .where(and(eq(reservations.id, reservationId), eq(reservations.restaurantId, restaurantId)))
      .limit(1);
    return to(row ? `/admin/reservations?date=${row.date}&reservation=${reservationId}` : "/admin/reservations");
  }

  const date = query.get("date");
  if (isDateStr(date)) return to(`/admin/reservations?date=${date}`);
  if (query.has("event")) return to("/admin/events");
  const voucherId = query.get("voucher");
  if (voucherId !== null) return to(isUuid(voucherId) ? `/admin/vouchers?voucher=${voucherId}` : "/admin/vouchers");
  if (query.has("activity")) return to("/admin/resources?tab=bookings");
  if (query.get("settings") === "notifications") return to("/admin/settings?tab=notifications");
  return to("/admin/dashboard");
}
