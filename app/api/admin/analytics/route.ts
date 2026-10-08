import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests } from "@/lib/db/schema";
import { eq, and, gte, lte, sql, desc, notInArray } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { requestedAnalyticsRange, restaurantInstantSql } from "@/lib/analytics/range";
import { apiError } from "@/lib/api-errors";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";

export async function GET(request: NextRequest) {
  const ctx = await authorize("analytics.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  // Days in the restaurant's calendar; the default ends on its today.
  const range = requestedAnalyticsRange(
    request.nextUrl.searchParams.get("from"),
    request.nextUrl.searchParams.get("to")
  );
  if ("error" in range) return apiError(range.error);
  const { from, to, days } = range;

  const baseWhere = and(
    eq(reservations.restaurantId, restaurantId),
    gte(reservations.date, from),
    lte(reservations.date, to)
  );

  const countedWhere = and(
    baseWhere,
    sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
  );

  // The page is open to roles that count but do not know the guests (the
  // accountant): they get the figures and no names.
  const showGuests = ctx.can("guests.read");

  const [
    totalsRow,
    daily,
    sourceRows,
    statusRows,
    hourRows,
    dowRows,
    occasionRows,
    leadTimeRow,
    topGuests,
    partySizeRow,
  ] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        booked: sql<number>`count(*) filter (where ${reservations.status} NOT IN ('cancelled', 'no_show'))::int`,
        cancelled: sql<number>`count(*) filter (where ${reservations.status} = 'cancelled')::int`,
        noShow: sql<number>`count(*) filter (where ${reservations.status} = 'no_show')::int`,
        completed: sql<number>`count(*) filter (where ${reservations.status} = 'completed')::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize}) filter (where ${reservations.status} NOT IN ('cancelled', 'no_show'))::int, 0)`,
        avgParty: sql<number>`coalesce(round(avg(${reservations.partySize}) filter (where ${reservations.status} NOT IN ('cancelled', 'no_show'))::numeric, 1)::float, 0)`,
      })
      .from(reservations)
      .where(baseWhere),

    db
      .select({
        date: reservations.date,
        reservations: sql<number>`count(*) filter (where ${reservations.status} NOT IN ('cancelled', 'no_show'))::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize}) filter (where ${reservations.status} NOT IN ('cancelled', 'no_show'))::int, 0)`,
        cancelled: sql<number>`count(*) filter (where ${reservations.status} = 'cancelled')::int`,
        noShow: sql<number>`count(*) filter (where ${reservations.status} = 'no_show')::int`,
      })
      .from(reservations)
      .where(baseWhere)
      .groupBy(reservations.date)
      .orderBy(reservations.date),

    db
      .select({
        source: reservations.source,
        count: sql<number>`count(*)::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
      })
      .from(reservations)
      .where(countedWhere)
      .groupBy(reservations.source),

    db
      .select({
        status: reservations.status,
        count: sql<number>`count(*)::int`,
      })
      .from(reservations)
      .where(baseWhere)
      .groupBy(reservations.status),

    db
      .select({
        hour: sql<number>`extract(hour from ${reservations.time})::int`,
        count: sql<number>`count(*)::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
      })
      .from(reservations)
      .where(countedWhere)
      .groupBy(sql`extract(hour from ${reservations.time})`)
      .orderBy(sql`extract(hour from ${reservations.time})`),

    db
      .select({
        // Postgres dow: 0=Sun..6=Sat. UI maps to Mon-first.
        dow: sql<number>`extract(dow from ${reservations.date})::int`,
        count: sql<number>`count(*)::int`,
        covers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
      })
      .from(reservations)
      .where(countedWhere)
      .groupBy(sql`extract(dow from ${reservations.date})`),

    db
      .select({
        occasion: reservations.occasion,
        count: sql<number>`count(*)::int`,
      })
      .from(reservations)
      .where(
        and(
          countedWhere,
          sql`${reservations.occasion} IS NOT NULL AND ${reservations.occasion} <> ''`
        )
      )
      .groupBy(reservations.occasion)
      .orderBy(desc(sql`count(*)`))
      .limit(8),

    db
      .select({
        // date + time are restaurant wall-clock time, created_at is an instant.
        avgHours: sql<number>`coalesce(round(avg(extract(epoch from (${restaurantInstantSql(reservations.date, reservations.time)} - ${reservations.createdAt})) / 3600)::numeric, 1)::float, 0)`,
      })
      .from(reservations)
      .where(countedWhere),

    showGuests
      ? db
          .select({
            guestId: reservations.guestId,
            firstName: guests.firstName,
            lastName: guests.lastName,
            visits: sql<number>`count(*)::int`,
            covers: sql<number>`coalesce(sum(${reservations.partySize})::int, 0)`,
          })
          .from(reservations)
          .innerJoin(guests, eq(reservations.guestId, guests.id))
          // Not the two rows that stand for nobody: every walk-in without a
          // name shares one guest row and so led the list as "Walk-in"
          // (AR-12), and deleted guests share another.
          .where(and(countedWhere, notInArray(guests.email, [WALKIN_GUEST_EMAIL, DELETED_GUEST_EMAIL])))
          .groupBy(reservations.guestId, guests.firstName, guests.lastName)
          .orderBy(desc(sql`count(*)`))
          .limit(10)
      : Promise.resolve([]),

    db
      .select({
        size: reservations.partySize,
        count: sql<number>`count(*)::int`,
      })
      .from(reservations)
      .where(countedWhere)
      .groupBy(reservations.partySize)
      .orderBy(reservations.partySize),
  ]);

  const totals = totalsRow[0];
  const noShowRate = totals.completed + totals.noShow > 0
    ? Math.round((totals.noShow / (totals.completed + totals.noShow)) * 1000) / 10
    : 0;
  const cancellationRate = totals.total > 0
    ? Math.round((totals.cancelled / totals.total) * 1000) / 10
    : 0;

  // Fill missing dates with zeros so the chart renders an even axis.
  const filledDaily: Array<{
    date: string;
    reservations: number;
    covers: number;
    cancelled: number;
    noShow: number;
  }> = [];
  const dailyMap = new Map(daily.map((d) => [d.date as string, d]));
  for (const key of days) {
    const row = dailyMap.get(key);
    filledDaily.push({
      date: key,
      reservations: row?.reservations ?? 0,
      covers: row?.covers ?? 0,
      cancelled: row?.cancelled ?? 0,
      noShow: row?.noShow ?? 0,
    });
  }

  return Response.json({
    range: { from, to },
    totals: {
      reservations: totals.booked,
      covers: totals.covers,
      cancelled: totals.cancelled,
      noShow: totals.noShow,
      avgPartySize: totals.avgParty,
      noShowRate,
      cancellationRate,
      avgLeadTimeHours: leadTimeRow[0]?.avgHours ?? 0,
    },
    daily: filledDaily,
    sources: sourceRows,
    statuses: statusRows,
    hours: hourRows,
    dayOfWeek: dowRows,
    occasions: occasionRows,
    partySizes: partySizeRow,
    topGuests,
    guestsHidden: !showGuests,
  });
}
