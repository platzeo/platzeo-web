import { type NextRequest } from "next/server";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurantClosures } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors } from "@/lib/api-errors";
import { change, recordEvent } from "@/lib/events";
import { addDaysStr, todayStr } from "@/lib/dates";

// Days without online booking (public holiday, company holiday). The weekly
// opening hours cannot express a single date; see lib/closures.ts for how the
// booking routes read these rows.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CLOSURES = 200;
/** Longest single closure: a season, not "forever" by a typo in the year. */
const MAX_DAYS = 366;

/** A calendar date that exists ("2026-02-31" does not). */
function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const closureSchema = z
  .object({
    // The sentences also stand for a missing key or a value that is no text:
    // the validator's own ones are English.
    startDate: z
      .string("Bitte ein gültiges Datum für den ersten Tag wählen")
      .refine(isRealDate, "Bitte ein gültiges Datum für den ersten Tag wählen"),
    endDate: z
      .string("Bitte ein gültiges Datum für den letzten Tag wählen")
      .refine(isRealDate, "Bitte ein gültiges Datum für den letzten Tag wählen")
      .optional(),
    note: z
      .string("Der Hinweis muss ein Text sein")
      .trim()
      .max(200, "Der Hinweis darf höchstens 200 Zeichen lang sein")
      .optional(),
  })
  .transform((v) => ({ ...v, endDate: v.endDate ?? v.startDate }));

function formatDay(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y}`;
}

function label(row: { startDate: string; endDate: string }): string {
  return row.startDate === row.endDate
    ? formatDay(row.startDate)
    : `${formatDay(row.startDate)} bis ${formatDay(row.endDate)}`;
}

function refuse(error: string, status = 400): Response {
  return apiError(status === 404 ? "NOT_FOUND" : "VALIDATION_FAILED", { error, status });
}

/** How many closures one answer holds at most. */
const MAX_LISTED = 1000;

/**
 * Closures, earliest first.
 *
 * Without parameters: the ones that are not over yet, which is what the
 * settings page lists. With `from` and/or `to` (YYYY-MM-DD): every closure
 * that touches that range, past ones included. The calendar asks this way,
 * so that a closed day of last month is still marked as closed (AO2-06).
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;

  const query = request.nextUrl.searchParams;
  const from = query.get("from") || null;
  const to = query.get("to") || null;
  for (const [parameter, value] of [["from", from], ["to", to]] as const) {
    if (value !== null && !isRealDate(value)) {
      return apiError("INVALID_PARAMETER", {
        error: `„${parameter}“ muss ein Datum der Form JJJJ-MM-TT sein.`,
        parameter,
      });
    }
  }
  if (from !== null && to !== null && to < from) {
    return apiError("INVALID_PARAMETER", {
      error: "„to“ darf nicht vor „from“ liegen.",
      parameter: "to",
    });
  }
  const ranged = from !== null || to !== null;

  const rows = await db
    .select({
      id: restaurantClosures.id,
      startDate: restaurantClosures.startDate,
      endDate: restaurantClosures.endDate,
      note: restaurantClosures.note,
    })
    .from(restaurantClosures)
    .where(
      and(
        eq(restaurantClosures.restaurantId, ctx.restaurantId),
        ranged
          ? and(
              from !== null ? gte(restaurantClosures.endDate, from) : undefined,
              to !== null ? lte(restaurantClosures.startDate, to) : undefined,
            )
          : gte(restaurantClosures.endDate, todayStr()),
      ),
    )
    .orderBy(asc(restaurantClosures.startDate))
    .limit(MAX_LISTED);

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("settings.hours");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
  const parsed = closureSchema.safeParse(body);
  if (!parsed.success) {
    // fieldErrors: German also for what no sentence above covers (a body that is no object).
    return refuse(Object.values(fieldErrors(parsed.error))[0] ?? "Bitte prüfen Sie Ihre Eingaben.");
  }
  const { startDate, endDate, note } = parsed.data;

  const today = todayStr();
  if (endDate < startDate) return refuse("Der letzte Tag darf nicht vor dem ersten liegen.");
  if (endDate < today) return refuse("Dieser Zeitraum liegt in der Vergangenheit.");
  if (endDate > addDaysStr(startDate, MAX_DAYS - 1)) {
    return refuse(`Ein Zeitraum darf höchstens ${MAX_DAYS} Tage lang sein.`);
  }

  const existing = await db
    .select({ id: restaurantClosures.id })
    .from(restaurantClosures)
    .where(
      and(
        eq(restaurantClosures.restaurantId, ctx.restaurantId),
        gte(restaurantClosures.endDate, today),
      ),
    );
  if (existing.length >= MAX_CLOSURES) {
    return refuse("Es sind bereits sehr viele Schließtage eingetragen. Bitte löschen Sie zuerst ältere Einträge.");
  }

  const [row] = await db
    .insert(restaurantClosures)
    .values({ restaurantId: ctx.restaurantId, startDate, endDate, note: note || null })
    .returning({
      id: restaurantClosures.id,
      startDate: restaurantClosures.startDate,
      endDate: restaurantClosures.endDate,
      note: restaurantClosures.note,
    });

  await recordEvent(ctx, {
    action: "settings.hours.updated",
    entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
    changes: change("Geschlossen", null, label(row)),
  });

  return Response.json(row, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const ctx = await authorize("settings.hours");
  if (ctx instanceof Response) return ctx;

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!z.string().uuid().safeParse(id).success) return refuse("Dieser Eintrag existiert nicht mehr.", 404);

  const [row] = await db
    .delete(restaurantClosures)
    .where(and(eq(restaurantClosures.id, id), eq(restaurantClosures.restaurantId, ctx.restaurantId)))
    .returning({ startDate: restaurantClosures.startDate, endDate: restaurantClosures.endDate });
  if (!row) return refuse("Dieser Eintrag existiert nicht mehr.", 404);

  await recordEvent(ctx, {
    action: "settings.hours.updated",
    entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
    changes: change("Geschlossen", label(row), null),
  });

  return Response.json({ ok: true });
}
