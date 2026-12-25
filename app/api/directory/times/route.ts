import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { isDateStr } from "@/lib/dates";
import { MOST_GUESTS } from "@/lib/directory/search";
import { TIMES_AT_ONCE, timesAllowed, timesOf } from "@/lib/directory/times";

/**
 * GET /api/directory/times?restaurants=<slug>,<slug>&date=&time=&partySize=
 *
 * The free tables around a time, for the rows of the directory that are on
 * the screen, by slug: `{ date, times }`, where `date` is a later one when the
 * wanted day is full. A restaurant that is not in the directory is left out.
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
  if (!(await timesAllowed(request, slugs.length))) return apiError("RATE_LIMITED");
  return Response.json({ times: await timesOf(slugs, { date, time, partySize }) }, { headers: { "Cache-Control": "no-store" } });
}
