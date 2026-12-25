import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { BookingConflictError } from "@/lib/availability";
import { isDateStr, todayStr } from "@/lib/dates";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { reservationAnswer } from "@/lib/reservation-answer";
import { GuestGoneError, guestEntry, type GuestEntry } from "@/lib/reservation-create";
import { dispatchCreated } from "@/lib/reservation-webhooks";
import { DuplicateSeriesError, MayNotEnterError, NeverOpenError, createSeries } from "@/lib/series";
import { SERIES_INTERVALS } from "@/lib/series/dates";

/** The fields of POST /api/admin/reservations that make sense for many dates, and how it repeats. */
const seriesSchema = z.object({
  date: z.string().refine(isDateStr, "Bitte ein Datum angeben"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Bitte eine Uhrzeit angeben"),
  partySize: z.number().int().min(1).max(200),
  intervalWeeks: z.literal([...SERIES_INTERVALS]),
  until: z.string().refine(isDateStr, "Bitte ein Datum angeben").nullable().optional(),
  guestId: z.string().uuid().optional(),
  guestFirstName: z.string().trim().min(1, "Bitte geben Sie den Namen ein.").max(100).optional(),
  guestLastName: z.string().trim().max(100).optional(),
  guestEmail: z.string().trim().max(254).email().or(z.literal("")).optional(),
  guestPhone: z.string().trim().max(50).optional(),
  tableId: z.string().uuid().optional(),
  combinedTableIds: z.array(z.string().uuid()).max(8).optional(),
  requiredTagIds: z.array(z.string().uuid()).optional(),
  areaId: z.string().uuid().optional(),
  occasion: z.string().max(100).optional(),
  notes: z.string().max(2000).optional(),
  notifyGuest: z.boolean().optional(),
});

/**
 * POST /api/admin/reservation-series: a reservation that repeats every one,
 * two or four weeks, until a day or without an end. Answers with the first
 * date and with what became of the others (lib/series).
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("reservations.create");
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = seriesSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  if (data.date < todayStr()) return validationError({ date: "Der erste Termin liegt in der Vergangenheit" });
  if (data.until && data.until <= data.date) return validationError({ until: "Das Ende liegt vor dem zweiten Termin" });
  if (data.guestId) {
    const denied = await ctx.require("guests.read");
    if (denied) return denied;
  }
  const guest: GuestEntry | null = data.guestId
    ? { kind: "known", id: data.guestId }
    : data.guestFirstName
      ? guestEntry({
          firstName: data.guestFirstName,
          lastName: data.guestLastName ?? "",
          email: data.guestEmail ?? "",
          phone: data.guestPhone ?? "",
          walkIn: false,
        })
      : null;
  if (!guest) return validationError({ guestFirstName: "Bitte geben Sie den Namen und eine Telefonnummer oder E-Mail-Adresse an" });

  try {
    const { series, created, outcome } = await createSeries(ctx, {
      restaurantId: ctx.restaurantId,
      date: data.date,
      time: data.time,
      partySize: data.partySize,
      intervalWeeks: data.intervalWeeks,
      until: data.until ?? null,
      guest,
      phone: data.guestPhone || null,
      table: {
        tableId: data.tableId ?? null,
        combinedTableIds: data.combinedTableIds ?? [],
        requiredTagIds: data.requiredTagIds,
        areaId: data.areaId,
      },
      occasion: data.occasion || null,
      notes: data.notes || null,
      notifyGuest: data.notifyGuest !== false,
    });
    for (const one of created) dispatchCreated(one);
    const [first] = created;
    return Response.json(
      { seriesId: series.id, first: await reservationAnswer(ctx, first.reservation, first.guest), outcome },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof GuestGoneError) return notFound("Diesen Gast gibt es nicht mehr");
    if (err instanceof NeverOpenError) {
      const message = `An keinem dieser Tage ist das Restaurant um ${data.time} Uhr geöffnet.`;
      return validationError({ time: message }, { error: message });
    }
    if (err instanceof MayNotEnterError) return apiError("RESTAURANT_ARCHIVED", { error: "Für dieses Restaurant können gerade keine Reservierungen angelegt werden." });
    if (err instanceof DuplicateSeriesError) return apiError("ALREADY_ENTERED");
    if (err instanceof BookingConflictError) return apiError("INVALID_TABLE");
    throw err;
  }
}
