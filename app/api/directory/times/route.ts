import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { isDateStr } from "@/lib/dates";
import { MOST_GUESTS } from "@/lib/directory/search";
import { TIMES_AT_ONCE, timesOf } from "@/lib/directory/times";
import { clientIp } from "@/lib/security";

/**
 * GET /api/directory/times?restaurants=<slug>,<slug>&date=&time=&partySize=
 *
 * The free tables around a time, for the rows of the directory that are on
 * the screen. A restaurant that is not in the directory is left out.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const slugs = (params.get("restaurants") ?? "").split(",").filter((slug) => /^[a-z0-9-]{1,63}$/.test(slug));
  const date = params.get("date") ?? "";
  const time = params.get("time") ?? "";
  const partySize = Number(params.get("partySize"));
  if (
    slugs.length === 0 ||
    slugs.length > TIMES_AT_ONCE ||
    !isDateStr(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !(Number.isInteger(partySize) && partySize >= 1 && partySize <= MOST_GUESTS)
  ) {
    return apiError("VALIDATION_FAILED");
  }
  // A person who scrolls through a long list stays far below this.
  const limit = await rateLimitDb(`directory:ip:${clientIp(request)}`, 120, 60_000);
  if (!limit.ok) return apiError("RATE_LIMITED");
  return Response.json({ times: await timesOf(slugs, { date, time, partySize }) }, { headers: { "Cache-Control": "no-store" } });
}
