import { type NextRequest } from "next/server";
import { v1Body, v1Error, v1Json, v1Query } from "@/lib/api-v1";
import { ClaimLost, claimIdempotencyKey, idempotencyKeyOf, inProgress } from "@/lib/api-v1-idempotency";
import { createV1Reservation, createdAnswer, decodeV1Cursor, listV1Reservations } from "@/lib/api-v1-reservations";
import { v1CreateReservation, v1ReservationQuery } from "@/lib/api-v1-schemas";
import { authorize } from "@/lib/permissions/authorize";
import type { ReservationStatusName } from "@/lib/reservation-status";

/** GET /api/v1/reservations: a page of reservations by day, or by last change. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("api.reservations.read", { api: true });
  if (ctx instanceof Response) return ctx;

  // A plus in the time zone arrives as a space when it was not encoded.
  const params = new URLSearchParams(request.nextUrl.searchParams);
  const since = params.getAll("updatedSince");
  if (since.length === 1) params.set("updatedSince", since[0].replace(/ (\d{2}:\d{2})$/, "+$1"));

  const query = v1Query(params, v1ReservationQuery);
  if (query instanceof Response) return query;
  const { from = null, to = null, limit } = query;
  if (from && to && from > to) {
    return v1Error(400, "INVALID_PARAMETER", "Der letzte Tag (to) liegt vor dem ersten (from).", { parameter: "to" });
  }
  const updatedSince = query.updatedSince === undefined ? null : new Date(query.updatedSince);
  const cursor = query.cursor === undefined ? null : decodeV1Cursor(query.cursor);
  if (query.cursor !== undefined && cursor?.by !== (updatedSince ? "change" : "visit")) {
    return v1Error(400, "INVALID_PARAMETER", "Dieser cursor gehört nicht zu dieser Liste. Bitte beginnen Sie ohne cursor.", {
      parameter: "cursor",
    });
  }
  const statuses = (query.status?.split(",") ?? []) as ReservationStatusName[];
  return v1Json(await listV1Reservations(ctx, { from, to, statuses, updatedSince, limit, cursor }));
}

/** POST /api/v1/reservations: books like the booking page. */
export async function POST(request: NextRequest) {
  const ctx = await authorize("api.reservations.write", { api: true });
  if (ctx instanceof Response) return ctx;

  const key = idempotencyKeyOf(request);
  if (key instanceof Response) return key;
  const input = await v1Body(request, v1CreateReservation);
  if (input instanceof Response) return input;

  const claim = key === null ? null : await claimIdempotencyKey(ctx, key, input);
  if (claim?.state === "refused") return claim.response;
  if (claim?.state === "repeat") return createdAnswer(ctx, claim.reservationId, true);

  try {
    const result = await createV1Reservation(ctx, input, claim?.note);
    return result.created ? createdAnswer(ctx, result.created.id, false) : result.refusal;
  } catch (err) {
    if (err instanceof ClaimLost) return inProgress();
    throw err;
  } finally {
    // Nothing was booked: the key can be used again.
    await claim?.release();
  }
}
