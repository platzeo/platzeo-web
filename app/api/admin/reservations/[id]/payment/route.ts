import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { reservations } from "@/lib/db/schema";
import { paymentsUnavailable } from "@/lib/payments/config";
import { markDeducted } from "@/lib/payments/staff";
import { paymentDetail } from "@/lib/payments/summary";
import { authorize, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";

type Params = { params: Promise<{ id: string }> };

/** Outside the day plan a reservation is answered like a missing one. */
async function visible(ctx: RestaurantContext, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const [row] = await db
    .select({ date: reservations.date, status: reservations.status })
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, ctx.restaurantId)))
    .limit(1);
  return !!row && (row.status === "seated" || canSeeReservationDate(ctx, row.date));
}

const answer = async (id: string) =>
  Response.json({ payment: await paymentDetail(id) }, { headers: { "Cache-Control": "no-store" } });

/**
 * GET /api/admin/reservations/[id]/payment
 *
 * `{ payment }`: the card or deposit of a reservation as the drawer and the
 * staff app show it, with what the guest accepted (PaymentDetail), or null.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const off = paymentsUnavailable();
  if (off) return off;
  const { id } = await params;
  return (await visible(ctx, id)) ? answer(id) : notFound("Reservierung nicht gefunden");
}

const schema = z.object({ deducted: z.boolean() });

/** POST /api/admin/reservations/[id]/payment { deducted }: the deposit was taken off the bill, or not. Answers like GET. */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await authorize("reservations.status");
  if (ctx instanceof Response) return ctx;
  const off = paymentsUnavailable();
  if (off) return off;
  const { id } = await params;
  if (!(await visible(ctx, id))) return notFound("Reservierung nicht gefunden");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    await markDeducted({ restaurantId: ctx.restaurantId, reservationId: id, by: ctx, userId: ctx.user.id, deducted: parsed.data.deducted });
  } catch (err) {
    return billingErrorResponse(err);
  }
  return answer(id);
}
