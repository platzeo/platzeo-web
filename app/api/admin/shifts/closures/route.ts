import { type NextRequest } from "next/server";
import { and, asc, eq, gte, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurantClosures } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors } from "@/lib/api-errors";
import { change, recordEvent, type Change } from "@/lib/events";
import { hoursText } from "@/lib/events/hours";
import { addDaysStr, isDateStr, todayStr } from "@/lib/dates";
import { SPECIAL_OPENING } from "@/lib/calendar-closures";
import { specialHoursSchema } from "@/lib/validations";

// Days whose opening differs from the week: closed (public holiday, company
// holiday), or open at the times in `hours`. lib/opening-hours.ts says what
// follows from these rows for a date.

const MAX_CLOSURES = 200;
/** Longest single closure: a season, not "forever" by a typo in the year. */
const MAX_DAYS = 366;


const closureSchema = z
  .object({
    // The sentences also stand for a missing key or a value that is no text:
    // the validator's own ones are English.
    startDate: z
      .string("Bitte ein gültiges Datum für den ersten Tag wählen")
      .refine(isDateStr, "Bitte ein gültiges Datum für den ersten Tag wählen"),
    endDate: z
      .string("Bitte ein gültiges Datum für den letzten Tag wählen")
      .refine(isDateStr, "Bitte ein gültiges Datum für den letzten Tag wählen")
      .optional(),
    // The opening times of these days; missing or null closes them.
    hours: specialHoursSchema.nullable().optional(),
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

type Entry = Pick<typeof restaurantClosures.$inferSelect, "startDate" | "endDate" | "hours">;

/** One entry in the activity log: "Sonderöffnung: 24.12.2026, 11:00–14:00". */
function entryChanges(before: Entry | null, after: Entry | null): Change[] {
  const text = (row: Entry | null, open: boolean) =>
    !row || !!row.hours !== open ? null : row.hours ? `${label(row)}, ${hoursText(row.hours)}` : label(row);
  return [
    ...change("Geschlossen", text(before, false), text(after, false)),
    ...change(SPECIAL_OPENING, text(before, true), text(after, true)),
  ];
}

function refuse(error: string, status = 400): Response {
  return apiError(status === 404 ? "NOT_FOUND" : "VALIDATION_FAILED", { error, status });
}

const GONE = "Dieser Eintrag existiert nicht mehr.";

const SHOWN = {
  id: restaurantClosures.id,
  startDate: restaurantClosures.startDate,
  endDate: restaurantClosures.endDate,
  hours: restaurantClosures.hours,
  note: restaurantClosures.note,
};

/**
 * What a request wants to store, or the answer that refuses it. `ownId`: the
 * entry it changes, which does not stand in its own way.
 */
async function readEntry(request: NextRequest, restaurantId: string, ownId: string | null) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = closureSchema.safeParse(body);
  if (!parsed.success) {
    // fieldErrors: German also for what no sentence above covers (a body that is no object).
    return refuse(Object.values(fieldErrors(parsed.error))[0] ?? "Bitte prüfen Sie Ihre Eingaben.");
  }
  const { startDate, endDate, note, hours } = parsed.data;

  const today = todayStr();
  if (endDate < startDate) return refuse("Der letzte Tag darf nicht vor dem ersten liegen.");
  if (endDate < today) return refuse("Dieser Zeitraum liegt in der Vergangenheit.");
  if (endDate > addDaysStr(startDate, MAX_DAYS - 1)) {
    return refuse(`Ein Zeitraum darf höchstens ${MAX_DAYS} Tage lang sein.`);
  }

  const others = await db
    .select(SHOWN)
    .from(restaurantClosures)
    .where(
      and(
        eq(restaurantClosures.restaurantId, restaurantId),
        gte(restaurantClosures.endDate, today),
        ownId ? ne(restaurantClosures.id, ownId) : undefined,
      ),
    );
  if (others.length >= MAX_CLOSURES) {
    return refuse("Es sind bereits sehr viele Tage eingetragen. Bitte löschen Sie zuerst ältere Einträge.");
  }
  // One entry per date. Entries of different length may overlap: the shorter
  // one counts (`specialDayOn`).
  if (others.some((o) => o.startDate === startDate && o.endDate === endDate)) {
    return refuse(
      startDate === endDate
        ? "Für diesen Tag gibt es schon einen Eintrag. Bitte ändern Sie ihn."
        : "Für diesen Zeitraum gibt es schon einen Eintrag. Bitte ändern Sie ihn.",
    );
  }
  return { startDate, endDate, hours: hours ?? null, note: note || null };
}

/** How many closures one answer holds at most. */
const MAX_LISTED = 1000;

/**
 * Closed days and days with hours of their own, earliest first.
 *
 * Without parameters: the ones that are not over yet, which is what the
 * settings page lists. With `from` and/or `to` (YYYY-MM-DD): every entry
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
    if (value !== null && !isDateStr(value)) {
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
    .select(SHOWN)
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

  const entry = await readEntry(request, ctx.restaurantId, null);
  if (entry instanceof Response) return entry;

  const [row] = await db
    .insert(restaurantClosures)
    .values({ restaurantId: ctx.restaurantId, ...entry })
    .returning(SHOWN);

  await recordEvent(ctx, {
    action: "settings.hours.updated",
    entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
    changes: entryChanges(null, row),
  });

  return Response.json(row, { status: 201 });
}

/** The id of the entry to change or delete, from the address. */
function entryId(request: NextRequest): string | null {
  const id = request.nextUrl.searchParams.get("id") ?? "";
  return z.string().uuid().safeParse(id).success ? id : null;
}

/** Replaces one entry (`?id=`) with the days, hours and note of the body. */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.hours");
  if (ctx instanceof Response) return ctx;

  const id = entryId(request);
  if (!id) return refuse(GONE, 404);
  const own = and(eq(restaurantClosures.id, id), eq(restaurantClosures.restaurantId, ctx.restaurantId));
  const [before] = await db.select(SHOWN).from(restaurantClosures).where(own).limit(1);
  if (!before) return refuse(GONE, 404);

  const entry = await readEntry(request, ctx.restaurantId, id);
  if (entry instanceof Response) return entry;

  const [row] = await db.update(restaurantClosures).set(entry).where(own).returning(SHOWN);
  if (!row) return refuse(GONE, 404);

  await recordEvent(ctx, {
    action: "settings.hours.updated",
    entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
    changes: entryChanges(before, row),
  });

  return Response.json(row);
}

export async function DELETE(request: NextRequest) {
  const ctx = await authorize("settings.hours");
  if (ctx instanceof Response) return ctx;

  const id = entryId(request);
  if (!id) return refuse(GONE, 404);

  const [row] = await db
    .delete(restaurantClosures)
    .where(and(eq(restaurantClosures.id, id), eq(restaurantClosures.restaurantId, ctx.restaurantId)))
    .returning(SHOWN);
  if (!row) return refuse(GONE, 404);

  await recordEvent(ctx, {
    action: "settings.hours.updated",
    entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
    changes: entryChanges(row, null),
  });

  return Response.json({ ok: true });
}
