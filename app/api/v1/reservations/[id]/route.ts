import { type NextRequest } from "next/server";
import { isV1Id, v1Body, v1Json } from "@/lib/api-v1";
import { changeV1Reservation, loadV1Reservation, v1ReservationNotFound } from "@/lib/api-v1-reservations";
import { v1ChangeReservation } from "@/lib/api-v1-schemas";
import { authorize } from "@/lib/permissions/authorize";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/reservations/{id} */
export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("api.reservations.read", { api: true });
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const reservation = isV1Id(id) ? await loadV1Reservation(ctx, id) : null;
  return reservation ? v1Json(reservation) : v1ReservationNotFound();
}

/** PATCH /api/v1/reservations/{id}: changes what the body names, like the admin. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await authorize("api.reservations.write", { api: true });
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isV1Id(id)) return v1ReservationNotFound();

  const input = await v1Body(request, v1ChangeReservation);
  if (input instanceof Response) return input;
  return changeV1Reservation(ctx, id, input);
}
