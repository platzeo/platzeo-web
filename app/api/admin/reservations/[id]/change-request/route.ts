/**
 * POST /api/admin/reservations/<id>/change-request { answer }: the
 * restaurant says yes or no to the change a guest asked for. `waitingFor`
 * "payment" in the answer to a yes: the guest has the link for a card or a
 * deposit, and until then the reservation is held.
 */
import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { reservations, restaurants } from "@/lib/db/schema";
import { apiError, isUuid, readJson, validationError, type ApiErrorCode } from "@/lib/api-errors";
import { acceptChangeRequest, declineChangeRequest } from "@/lib/guest-change";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";
import { dispatchWebhook } from "@/lib/webhooks";

const NOT_FOUND = "Reservierung nicht gefunden";
const bodySchema = z.object({ answer: z.enum(["accept", "decline"]) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("reservations.update");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound(NOT_FOUND);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const [found] = await db
    .select({ date: reservations.date, restaurant: restaurants })
    .from(reservations)
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, ctx.restaurantId)))
    .limit(1);
  if (!found || !canSeeReservationDate(ctx, found.date)) return notFound(NOT_FOUND);

  if (parsed.data.answer === "decline") {
    if (!(await declineChangeRequest(ctx.restaurantId, id, ctx))) return apiError("CHANGE_REQUEST_GONE");
    return Response.json({ status: "declined" });
  }
  const result = await acceptChangeRequest(found.restaurant, id, ctx);
  if (!result.ok) {
    return apiError(
      { no_table: "CHANGE_REQUEST_NO_TABLE", past: "CHANGE_REQUEST_PAST", gone: "CHANGE_REQUEST_GONE" }[result.reason] as ApiErrorCode,
    );
  }
  dispatchWebhook({
    restaurantId: ctx.restaurantId,
    event: result.before.status === "pending" && result.after.status === "confirmed" ? "reservation.confirmed" : "reservation.updated",
    data: { reservation: result.after },
  });
  return Response.json({ status: "accepted", date: result.after.date, waitingFor: result.after.waitingFor });
}
