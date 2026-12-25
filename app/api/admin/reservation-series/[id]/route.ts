import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { isDateStr } from "@/lib/dates";
import { db } from "@/lib/db";
import { reservationSeries } from "@/lib/db/schema";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";
import { reservationStatusLabel } from "@/lib/reservation-status";
import { dispatchCreated } from "@/lib/reservation-webhooks";
import { changeFollowing } from "@/lib/series/following";
import { dispatchReservationChange } from "@/lib/webhooks";

const NOT_FOUND = "Serie nicht gefunden";

/** Nothing was changed: one of the steps is not for this person. */
const FORBIDDEN_TEXT = {
  see: "Ihre Rolle zeigt nur den heutigen Tag. Die folgenden Termine kann nur jemand ändern, der alle Tage sieht. Es wurde nichts geändert.",
  update: "Ihre Rolle darf Reservierungen nicht bearbeiten. Es wurde nichts geändert.",
  cancel: "Dabei würden Termine storniert, und das darf Ihre Rolle nicht. Es wurde nichts geändert.",
  create: "Dabei würden Termine neu angelegt, und das ist mit Ihrer Rolle oder Ihrem Tarif gerade nicht möglich. Es wurde nichts geändert.",
};

/** GET: how the reservation repeats. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound(NOT_FOUND);
  const [series] = await db
    .select({ id: reservationSeries.id, intervalWeeks: reservationSeries.intervalWeeks, until: reservationSeries.until })
    .from(reservationSeries)
    .where(and(eq(reservationSeries.id, id), eq(reservationSeries.restaurantId, ctx.restaurantId)))
    .limit(1);
  return series ? Response.json(series) : notFound(NOT_FOUND);
}

const changeSchema = z.object({
  /** This date and all that follow. */
  from: z.string().uuid(),
  /** The revision of that reservation on the screen, as in PATCH /api/admin/reservations/[id]. */
  revision: z.number().int().min(1).optional(),
  status: z.literal("cancelled").optional(),
  date: z.string().refine(isDateStr, "Dieses Datum gibt es nicht").optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Ungültiges Zeitformat (HH:MM)").optional(),
  partySize: z.number().int().min(1).max(200).optional(),
  durationMinutes: z.number().int().min(15).max(MAX_VISIT_MINUTES).optional(),
  tableId: z.string().uuid().nullable().optional(),
  combinedTableIds: z.array(z.string().uuid()).max(8).optional(),
  notes: z.string().max(2000).nullable().optional(),
  occasion: z.string().max(100).nullable().optional(),
  /** The number of these bookings; needs `guests.read` as well. */
  phone: z.string().trim().max(50).nullable().optional(),
  notifyGuest: z.boolean().optional(),
});

/**
 * PATCH: changes or cancels one date and every later one. A new `date` moves
 * all of them by as many days. The dates that find no table are kept without
 * one and named in the answer.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["reservations.update", "reservations.cancel"]);
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound(NOT_FOUND);

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = changeSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { from, revision, status, notifyGuest, ...patch } = parsed.data;
  const denied = await ctx.require(status ? "reservations.cancel" : "reservations.update");
  if (denied) return denied;
  if (patch.phone !== undefined) {
    const unseen = await ctx.require("guests.read");
    if (unseen) return unseen;
    patch.phone ||= null;
  }

  const result = await changeFollowing({
    restaurantId: ctx.restaurantId,
    seriesId: id,
    reservationId: from,
    revision,
    by: ctx,
    may: { see: (date) => canSeeReservationDate(ctx, date), can: (permission) => ctx.can(permission) },
    notifyGuest: notifyGuest !== false,
    cancel: status === "cancelled",
    patch,
  });
  if (!result.ok) {
    switch (result.reason) {
      case "stale":
        return apiError("RESERVATION_CHANGED", { changed: result.changed });
      case "over":
        return apiError("SERIES_DATE_OVER");
      case "closed":
        return apiError("SERIES_CLOSED");
      case "forbidden":
        return apiError("FORBIDDEN", { error: FORBIDDEN_TEXT[result.missing] });
      case "invalid_table":
        return apiError("INVALID_TABLE");
      case "table_taken":
        return apiError("TABLE_NOT_AVAILABLE", { error: result.message });
      case "status":
        return Response.json(
          {
            error: `Der Status kann nicht von „${reservationStatusLabel(result.current.status)}“ auf „${reservationStatusLabel(result.next)}“ geändert werden`,
            code: "INVALID_STATUS_CHANGE",
          },
          { status: 409 },
        );
      default:
        return notFound(NOT_FOUND);
    }
  }
  for (const { before, after } of result.changed) dispatchReservationChange(before, after);
  for (const one of result.created) dispatchCreated(one);
  return Response.json({ outcome: result.outcome, guestNotified: result.guestNotified });
}
