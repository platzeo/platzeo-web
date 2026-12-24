import { type NextRequest } from "next/server";
import { isV1Id, v1Body } from "@/lib/api-v1";
import { changeV1Reservation, v1ReservationNotFound } from "@/lib/api-v1-reservations";
import { v1CancelReservation } from "@/lib/api-v1-schemas";
import { authorize } from "@/lib/permissions/authorize";

/** POST /api/v1/reservations/{id}/cancel: cancels a reservation, declines a request. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("api.reservations.write", { api: true });
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isV1Id(id)) return v1ReservationNotFound();
  const input = await v1Body(request, v1CancelReservation);
  if (input instanceof Response) return input;
  return changeV1Reservation(ctx, id, { ...input, status: "cancelled" });
}
