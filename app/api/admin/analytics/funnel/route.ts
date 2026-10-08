import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { bookingEvents } from "@/lib/db/schema";
import { eq, and, gte, lte, sql, desc } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

function isoDate(d: Date): string {
  return d.toISOString().split("T")[0];
}

function parseDateParam(value: string | null, fallback: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  return value;
}

export async function GET(request: NextRequest) {
  const ctx = await authorize("analytics.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  const today = new Date();
  const defaultFrom = new Date(today);
  defaultFrom.setDate(today.getDate() - 29);

  const from = parseDateParam(
    request.nextUrl.searchParams.get("from"),
    isoDate(defaultFrom),
  );
  const to = parseDateParam(
    request.nextUrl.searchParams.get("to"),
    isoDate(today),
  );

  // booking_events.created_at is a timestamp; turn the inclusive end-day
  // into the exclusive next-day at midnight so we capture all of `to`.
  const fromDate = new Date(from + "T00:00:00Z");
  const toExclusive = new Date(to + "T00:00:00Z");
  toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);

  const baseWhere = and(
    eq(bookingEvents.restaurantId, restaurantId),
    gte(bookingEvents.createdAt, fromDate),
    lte(bookingEvents.createdAt, toExclusive),
  );

  const [
    funnelRows,
    daily,
    requestedTimeRows,
    requestedDateRows,
    partySizeRows,
    referrerRows,
    deviceRows,
    avgDurationRow,
  ] = await Promise.all([
    // Sessions per step (count distinct sessionId by event)
    db
      .select({
        event: bookingEvents.event,
        sessions: sql<number>`count(distinct ${bookingEvents.sessionId})::int`,
        events: sql<number>`count(*)::int`,
      })
      .from(bookingEvents)
      .where(baseWhere)
      .groupBy(bookingEvents.event),

    // Daily session counts + conversions
    db
      .select({
        date: sql<string>`to_char(${bookingEvents.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`,
        sessions: sql<number>`count(distinct ${bookingEvents.sessionId})::int`,
        conversions: sql<number>`count(distinct ${bookingEvents.sessionId}) filter (where ${bookingEvents.event} = 'submit_succeeded')::int`,
      })
      .from(bookingEvents)
      .where(baseWhere)
      .groupBy(sql`to_char(${bookingEvents.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`)
      .orderBy(sql`to_char(${bookingEvents.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`),

    // Requested times — what guests *try to book* (independent of completion)
    db
      .select({
        time: bookingEvents.bookingTime,
        count: sql<number>`count(*)::int`,
      })
      .from(bookingEvents)
      .where(
        and(
          baseWhere,
          eq(bookingEvents.event, "time_selected"),
          sql`${bookingEvents.bookingTime} IS NOT NULL`,
        ),
      )
      .groupBy(bookingEvents.bookingTime)
      .orderBy(desc(sql`count(*)`))
      .limit(15),

    // Requested dates
    db
      .select({
        date: bookingEvents.bookingDate,
        count: sql<number>`count(*)::int`,
      })
      .from(bookingEvents)
      .where(
        and(
          baseWhere,
          eq(bookingEvents.event, "date_selected"),
          sql`${bookingEvents.bookingDate} IS NOT NULL`,
        ),
      )
      .groupBy(bookingEvents.bookingDate)
      .orderBy(desc(sql`count(*)`))
      .limit(15),

    // Party sizes selected (regardless of completion)
    db
      .select({
        size: bookingEvents.partySize,
        count: sql<number>`count(distinct ${bookingEvents.sessionId})::int`,
      })
      .from(bookingEvents)
      .where(
        and(
          baseWhere,
          eq(bookingEvents.event, "party_size_selected"),
          sql`${bookingEvents.partySize} IS NOT NULL`,
        ),
      )
      .groupBy(bookingEvents.partySize)
      .orderBy(bookingEvents.partySize),

    // Top referrers (extract host from URL)
    db
      .select({
        referrer: sql<string>`coalesce(nullif(substring(${bookingEvents.referrer} from '^https?://([^/]+)'), ''), '(direkt)')`,
        sessions: sql<number>`count(distinct ${bookingEvents.sessionId})::int`,
      })
      .from(bookingEvents)
      .where(and(baseWhere, eq(bookingEvents.event, "view")))
      .groupBy(sql`coalesce(nullif(substring(${bookingEvents.referrer} from '^https?://([^/]+)'), ''), '(direkt)')`)
      .orderBy(desc(sql`count(distinct ${bookingEvents.sessionId})`))
      .limit(8),

    // Mobile vs desktop (very rough UA sniff)
    db
      .select({
        bucket: sql<string>`case when ${bookingEvents.userAgent} ~* 'mobi|iphone|android' then 'mobile' else 'desktop' end`,
        sessions: sql<number>`count(distinct ${bookingEvents.sessionId})::int`,
      })
      .from(bookingEvents)
      .where(and(baseWhere, eq(bookingEvents.event, "view")))
      .groupBy(sql`case when ${bookingEvents.userAgent} ~* 'mobi|iphone|android' then 'mobile' else 'desktop' end`),

    // Avg session length (last - first event per session, in seconds)
    db.execute(sql<{ avg_seconds: number }>`
      select coalesce(avg(extract(epoch from (max_at - min_at)))::int, 0)::int as avg_seconds
      from (
        select session_id,
          min(created_at) as min_at,
          max(created_at) as max_at
        from booking_events
        where restaurant_id = ${restaurantId}
          and created_at >= ${fromDate.toISOString()}
          and created_at < ${toExclusive.toISOString()}
        group by session_id
      ) s
    `),
  ]);

  const sessionsByEvent: Record<string, number> = {};
  for (const r of funnelRows) {
    sessionsByEvent[r.event] = r.sessions;
  }

  const totalSessions = sessionsByEvent.view ?? 0;
  const reachedDate = sessionsByEvent.date_selected ?? 0;
  const reachedTime = sessionsByEvent.time_selected ?? 0;
  const reachedSubmit = sessionsByEvent.submit_started ?? 0;
  const succeeded = sessionsByEvent.submit_succeeded ?? 0;
  const failed = sessionsByEvent.submit_failed ?? 0;

  const conversionRate =
    totalSessions > 0
      ? Math.round((succeeded / totalSessions) * 1000) / 10
      : 0;

  // Fill missing days with zeros
  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  const filledDaily: Array<{
    date: string;
    sessions: number;
    conversions: number;
  }> = [];
  const start = new Date(from + "T00:00:00");
  const end = new Date(to + "T00:00:00");
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const key = isoDate(d);
    const row = dailyMap.get(key);
    filledDaily.push({
      date: key,
      sessions: row?.sessions ?? 0,
      conversions: row?.conversions ?? 0,
    });
  }

  const avgSessionSeconds =
    Number(
      (avgDurationRow[0] as { avg_seconds?: number | string } | undefined)
        ?.avg_seconds ?? 0,
    ) || 0;

  return Response.json({
    range: { from, to },
    funnel: {
      view: totalSessions,
      date_selected: reachedDate,
      time_selected: reachedTime,
      submit_started: reachedSubmit,
      submit_succeeded: succeeded,
      submit_failed: failed,
    },
    totals: {
      sessions: totalSessions,
      conversions: succeeded,
      failures: failed,
      conversionRate,
      avgSessionSeconds,
    },
    daily: filledDaily,
    requestedTimes: requestedTimeRows.map((r) => ({
      time: (r.time as string).slice(0, 5),
      count: r.count,
    })),
    requestedDates: requestedDateRows.map((r) => ({
      date: r.date as string,
      count: r.count,
    })),
    partySizes: partySizeRows.map((r) => ({
      size: r.size ?? 0,
      count: r.count,
    })),
    referrers: referrerRows,
    devices: deviceRows,
  });
}
