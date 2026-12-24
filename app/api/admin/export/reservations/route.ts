import { type NextRequest } from "next/server";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, reservations, reservationStatusEnum, tables } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { daysBetweenStr, isDateStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { csvFile } from "@/lib/export/csv";
import { reservationRows } from "@/lib/export/reservations-csv";
import { displayEmail } from "@/lib/guest-placeholder";
import { authorize } from "@/lib/permissions/authorize";
import { matchesSearch, parseSearch } from "@/lib/search";

/** Ten years: everything there is, and still a limit for a mistyped year. */
const MAX_DAYS = 3660;

/**
 * GET /api/admin/export/reservations?from=&to=[&status=][&q=]
 *
 * The reservations of a period as CSV, with the filters of the list: one
 * status, and a guest by name, address or phone number.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("guests.export");
  if (ctx instanceof Response) return ctx;
  const refused = await ctx.require("reservations.read_all");
  if (refused) return refused;

  const params = request.nextUrl.searchParams;
  const [from, to] = [params.get("from"), params.get("to")];
  if (!isDateStr(from) || !isDateStr(to)) {
    return apiError("INVALID_PARAMETER", { error: "Bitte wählen Sie Beginn und Ende des Zeitraums." });
  }
  if (from > to) return apiError("INVALID_PARAMETER", { error: "Der Beginn des Zeitraums liegt nach dem Ende." });
  if (daysBetweenStr(from, to) > MAX_DAYS) {
    return apiError("INVALID_PARAMETER", { error: "Der Zeitraum ist zu lang. Möglich sind höchstens zehn Jahre." });
  }
  const wanted = params.get("status");
  const status = reservationStatusEnum.enumValues.find((s) => s === wanted);
  if (wanted && !status) return apiError("INVALID_PARAMETER", { error: "Diesen Status gibt es nicht." });

  const limited = await rateLimitDb(`export-reservations:${ctx.user.id}`, 30, 60 * 60 * 1000);
  if (!limited.ok) return apiError("RATE_LIMITED");

  const query = parseSearch((params.get("q") ?? "").slice(0, 100));
  const rows = await db
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .where(
      and(
        eq(reservations.restaurantId, ctx.restaurantId),
        gte(reservations.date, from),
        lte(reservations.date, to),
        status ? eq(reservations.status, status) : undefined,
      ),
    )
    .orderBy(asc(reservations.date), asc(reservations.time), asc(reservations.createdAt), asc(reservations.id));
  const found = rows.filter(({ guest: g }) =>
    matchesSearch(query, [g?.firstName, g?.lastName, displayEmail(g?.email)], g?.phone),
  );
  const names = await db
    .select({ id: tables.id, name: tables.name })
    .from(tables)
    .where(eq(tables.restaurantId, ctx.restaurantId));

  await recordEvent(ctx, { action: "reservation.exported", meta: { from, to, rows: found.length } });
  return csvFile(`Reservierungen_${from}_${to}.csv`, reservationRows(found, new Map(names.map((t) => [t.id, t.name]))));
}
