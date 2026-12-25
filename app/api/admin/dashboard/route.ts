import { db } from "@/lib/db";
import { reservations, tables } from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { todayStr } from "@/lib/dates";
import { countOpenRequests } from "@/lib/open-requests";

/**
 * GET /api/admin/dashboard
 *
 * The figures of the day for the staff app's Start screen:
 *
 *   date           the restaurant's calendar day
 *   reservations   today's reservations by status, and their covers
 *   tables         the tables by status
 *   inHouse        every party that is seated right now, whatever date its
 *                  reservation carries: `parties`, `covers`, and of those
 *                  parties `fromEarlierDays` (a service that runs past
 *                  midnight; see lib/seated-now.ts). `reservations.seated`
 *                  counts today's only.
 *   openRequests   pending reservations dated today or later, the number the
 *                  web admin shows (lib/open-requests.ts)
 */
export async function GET() {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  // The restaurant's day, not the UTC day: after midnight in Berlin the UTC
  // date is still yesterday for one or two hours.
  const today = todayStr();

  // Run queries in parallel
  const [reservationStats, tableStats, seatedStats, openRequests] = await Promise.all([
    // Today's reservation stats
    db
      .select({
        total: sql<number>`count(*)::int`,
        confirmed: sql<number>`count(*) filter (where ${reservations.status} = 'confirmed')::int`,
        seated: sql<number>`count(*) filter (where ${reservations.status} = 'seated')::int`,
        completed: sql<number>`count(*) filter (where ${reservations.status} = 'completed')::int`,
        cancelled: sql<number>`count(*) filter (where ${reservations.status} = 'cancelled')::int`,
        noShow: sql<number>`count(*) filter (where ${reservations.status} = 'no_show')::int`,
        pending: sql<number>`count(*) filter (where ${reservations.status} = 'pending' and ${reservations.waitingFor} <> 'payment')::int`,
        totalCovers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          eq(reservations.date, today)
        )
      ),

    // Table status counts
    db
      .select({
        total: sql<number>`count(*)::int`,
        free: sql<number>`count(*) filter (where ${tables.status} = 'free')::int`,
        reserved: sql<number>`count(*) filter (where ${tables.status} = 'reserved')::int`,
        occupied: sql<number>`count(*) filter (where ${tables.status} = 'occupied')::int`,
        maintenance: sql<number>`count(*) filter (where ${tables.status} = 'maintenance')::int`,
      })
      .from(tables)
      .where(eq(tables.restaurantId, restaurantId)),

    // Who is in the house: seated is seated, on whatever day the visit began.
    db
      .select({
        parties: sql<number>`count(*)::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
        fromEarlierDays: sql<number>`count(*) filter (where ${reservations.date} < ${today}::date)::int`,
      })
      .from(reservations)
      .where(and(eq(reservations.restaurantId, restaurantId), eq(reservations.status, "seated"))),

    countOpenRequests(ctx),
  ]);

  return Response.json({
    date: today,
    reservations: reservationStats[0],
    tables: tableStats[0],
    inHouse: seatedStats[0] ?? { parties: 0, covers: 0, fromEarlierDays: 0 },
    openRequests,
  });
}
