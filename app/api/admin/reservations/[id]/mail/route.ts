import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { apiError, isUuid } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { guests, reservations } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { failedGuestMail, lastGuestText, outcomeOf, resendGuestMail } from "@/lib/events/mail/guest-failure";
import { guestMailName } from "@/lib/events/mail/guest-kinds";
import { reservationLabel } from "@/lib/events/reservations";
import { authorize, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { canSeeReservationDate } from "@/lib/permissions/day-plan";

const RESERVATION_NOT_FOUND = "Reservierung nicht gefunden";

type Params = { params: Promise<{ id: string }> };

async function load(ctx: RestaurantContext, id: string) {
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, ctx.restaurantId)))
    .limit(1);
  // Outside the day plan a reservation is answered like a missing one.
  if (!row || !(row.reservation.status === "seated" || canSeeReservationDate(ctx, row.reservation.date))) return null;
  return row;
}

/**
 * GET /api/admin/reservations/[id]/mail
 *
 * `{ failed: null }`, or the mail the guest of this reservation did not get:
 * `{ failed: { kind, name, reason, address } }`. `reason` is `refused` (the
 * address was turned down) or `late` (the mail server did not take it in
 * time). `address` is null without `guests.read`.
 *
 * `text`: the newest text message to the guest, `{ kind, name, state }` with
 * `waiting`, `sent`, `unconfirmed`, `delivered`, `unknown` or
 * `failed` (lib/events/mail/guest-failure.ts), or null.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!(await load(ctx, id))) return notFound(RESERVATION_NOT_FOUND);

  const [failed, text] = await Promise.all([failedGuestMail(id), lastGuestText(id)]);
  return Response.json({
    text: text && { ...text, name: guestMailName(text.kind) },
    failed: failed && {
      kind: failed.kind,
      name: guestMailName(failed.kind),
      reason: failed.reason,
      address: ctx.can("guests.read") ? failed.address : null,
    },
  });
}

/**
 * POST /api/admin/reservations/[id]/mail
 *
 * Sends the mail that did not arrive again, to the address the guest has
 * now. 409 when nothing is missing or a colleague is sending it, 429 within
 * a minute of the last attempt. The answer says how it went: `{ state }` is
 * `sent`, `failed`, `waiting` (the mail server is away, the mail goes out as
 * soon as it is back) or `skipped` (the reservation changed, the mail was
 * not true any more).
 */
export async function POST(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("reservations.update");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const row = await load(ctx, id);
  if (!row) return notFound(RESERVATION_NOT_FOUND);

  const resent = await resendGuestMail(id);
  if (resent.queued === null) {
    if (!resent.retryAfter) return apiError("NO_MAIL_MISSING");
    return Response.json(
      { error: "Diese E-Mail wurde gerade erst gesendet. Bitte warten Sie eine Minute.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(resent.retryAfter) } },
    );
  }
  const { queued, mail } = resent;

  const label = reservationLabel(row.reservation, row.guest);
  await recordEvent(ctx, {
    action: "reservation.mail_resent",
    entity: { type: "reservation", id, label },
    summary: `E-Mail „${guestMailName(mail.kind)}“ erneut gesendet: ${label}`,
    meta: { mail: mail.kind },
    realtime: false,
  });
  return Response.json({ state: await outcomeOf(queued) });
}
