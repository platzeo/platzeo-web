/**
 * POST /api/admin/reservations/<id>/accept-offer: staff take a table that was
 * offered from the waitlist for the guest, who said yes on the phone. An
 * action of its own, so nobody does it by confirming what looks like a
 * request (OFFER_WAITS_FOR_GUEST on the PATCH next door).
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations, waitlistEntries } from "@/lib/db/schema";
import { apiError, isUuid } from "@/lib/api-errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";
import { acceptOffer } from "@/lib/waitlist";

const NOT_FOUND = "Dieses Angebot besteht nicht mehr.";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("reservations.status");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound(NOT_FOUND);
  const [found] = await db
    .select({ entryId: waitlistEntries.id, date: reservations.date })
    .from(waitlistEntries)
    .innerJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
    .where(and(eq(reservations.id, id), eq(waitlistEntries.restaurantId, ctx.restaurantId)))
    .limit(1);
  if (!found || !canSeeReservationDate(ctx, found.date)) return notFound(NOT_FOUND);
  const result = await acceptOffer(ctx.restaurantId, found.entryId, { by: ctx });
  if (!result.ok) return apiError("OFFER_EXPIRED");
  return Response.json({ id, status: result.reservation.status });
}
