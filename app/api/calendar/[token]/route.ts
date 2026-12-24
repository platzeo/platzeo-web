import { type NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { readCalendarFeed } from "@/lib/integrations/calendar-feed";
import { clientIp } from "@/lib/security";

/**
 * GET /api/calendar/<secret>.ics: a person's reservations for their calendar
 * (lib/integrations/calendar-feed.ts). Whoever has the address reads it, so
 * an unknown one and one that has ended get the same answer.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
  const limit = await rateLimitDb(`calendar:${clientIp(request)}`, 120, 60_000);
  if (!limit.ok) {
    return new Response("Zu viele Anfragen.", { status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfter) } });
  }
  const calendar = await readCalendarFeed((await params).token);
  if (calendar === null) return new Response("Diesen Kalender gibt es nicht (mehr).", { status: 404, headers });
  return new Response(calendar, {
    headers: {
      ...headers,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="reservierungen.ics"',
    },
  });
}
