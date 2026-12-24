import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { guests, resources, resourceBookings, resourceBookingStatusEnum } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { recordEvent, diff, touched } from "@/lib/events";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { resourceLocks } from "@/lib/availability";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { guestLangOf } from "@/lib/guest-language";
import { sendNotConfirmedEmail } from "@/lib/email/not-confirmed";
import {
  bookingAuditLabel,
  hasMailAddress,
  isComing,
  loadRestaurantForMail,
  noUnitFree,
  sendBookingCancelledMail,
  sendBookingConfirmedMail,
} from "@/lib/resource-admin";
import { inHouseBlock, loadHouseBlocks } from "@/lib/resource-event-blocks";

const NOT_FOUND = { error: "Buchung nicht gefunden" };

type Booking = typeof resourceBookings.$inferSelect;

/** The booking with the activity and the guest it belongs to, inside the restaurant. */
async function loadBooking(id: string, restaurantId: string) {
  const [row] = await db
    .select({ booking: resourceBookings, resource: resources, guest: guests })
    .from(resourceBookings)
    .leftJoin(resources, eq(resourceBookings.resourceId, resources.id))
    .leftJoin(
      guests,
      and(eq(guests.id, resourceBookings.guestId), eq(guests.restaurantId, resourceBookings.restaurantId)),
    )
    .where(and(eq(resourceBookings.id, id), eq(resourceBookings.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

const patchSchema = z.object({
  status: z.enum(resourceBookingStatusEnum.enumValues).optional(),
  notes: z.string().max(2000, "Höchstens 2000 Zeichen").nullable().optional(),
  partySize: z.number().int("Bitte eine ganze Zahl angeben.").min(1, "Mindestens 1 Person").max(500).optional(),
  /** false: change the status without a mail to the guest. */
  notifyGuest: z.boolean().optional(),
  /** true: bring a booking back although no unit is free in its time. */
  force: z.boolean().optional(),
});

const HOLDS_A_UNIT: ReadonlySet<Booking["status"]> = new Set(["pending", "confirmed", "completed"]);

/**
 * Changes status, notes or the number of persons.
 *
 * - More persons than the activity allows: 400.
 * - Bringing a cancelled or no-show booking back while no unit is free in
 *   its time: 409 RESOURCE_FULL. `force: true` does it anyway.
 * - The guest gets a mail when a booking becomes confirmed that they do not
 *   know as confirmed (a request, or a cancelled booking that is on again)
 *   and when a booking that is still to come is cancelled; a request that is
 *   cancelled is told as declined. A confirmed booking set back to open is
 *   told that its confirmation does not hold yet. Nothing is sent for other changes, for a
 *   guest without an address, or with `notifyGuest: false`. `guestNotified`
 *   in the answer says what happened.
 * - A booking that becomes open or confirmed (a request is accepted, a
 *   cancelled one is brought back) while an event takes the whole house in
 *   its time is accepted and reported in `warnings` (`EVENT_WHOLE_HOUSE`),
 *   as on POST: the booking page offers no activity then, staff may know
 *   better.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.bookings.update");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  const found = await loadBooking(id, restaurantId);
  if (!found) return apiError("NOT_FOUND", NOT_FOUND);
  const { resource, guest } = found;

  if (data.partySize !== undefined && resource && data.partySize > resource.maxPartySize) {
    return validationError({
      partySize: `Für diese Aktivität sind höchstens ${resource.maxPartySize} Personen möglich.`,
    });
  }

  const updates: Partial<typeof resourceBookings.$inferInsert> = { updatedAt: new Date() };
  if (data.notes !== undefined) updates.notes = data.notes;
  if (data.status !== undefined) updates.status = data.status;
  if (data.partySize !== undefined) updates.partySize = data.partySize;

  class Full extends Error {}
  let result: { before: Booking; updated: Booking; takesUnitAgain: boolean } | null;
  try {
    result = await db.transaction(async (tx) => {
      // Who takes a unit waits for the others who do, then reads the booking
      // again: the guest may have cancelled it a moment ago.
      if (data.status !== undefined && HOLDS_A_UNIT.has(data.status) && resource) {
        for (const lock of resourceLocks(resource, found.booking)) await tx.execute(lock);
      }
      const [before] = await tx
        .select()
        .from(resourceBookings)
        .where(and(eq(resourceBookings.id, id), eq(resourceBookings.restaurantId, restaurantId)))
        .for("update");
      if (!before) return null;
      // A booking that held no unit (cancelled, not shown up) takes one again.
      const takesUnitAgain =
        data.status !== undefined && HOLDS_A_UNIT.has(data.status) && !HOLDS_A_UNIT.has(before.status);
      if (takesUnitAgain && resource && !data.force && (await noUnitFree(tx, resource, before, before.id))) {
        throw new Full();
      }
      const [updated] = await tx
        .update(resourceBookings)
        .set(updates)
        .where(and(eq(resourceBookings.id, id), eq(resourceBookings.restaurantId, restaurantId)))
        .returning();
      return { before, updated, takesUnitAgain };
    });
  } catch (err) {
    if (err instanceof Full) {
      return apiError("RESOURCE_FULL", {
        error:
          "In dieser Zeit ist die Aktivität inzwischen ausgebucht. Die Buchung würde sie überbuchen.",
      });
    }
    console.error("updating a resource booking failed", err);
    return apiError("INTERNAL_ERROR");
  }
  if (!result) return apiError("NOT_FOUND", NOT_FOUND);
  const { before, updated, takesUnitAgain } = result;

  // Notes can hold personal data: that they changed is recorded, not what they say.
  const changes = [
    ...diff(before, updated, ["status", "partySize"]),
    ...touched(before, updated, ["notes"]),
  ];
  if (changes.length > 0) {
    const cancelled = updated.status === "cancelled" && before.status !== "cancelled";
    await recordEvent(ctx, {
      action: cancelled ? "resource.booking.cancelled" : "resource.booking.updated",
      entity: {
        type: "resource_booking",
        id: updated.id,
        label: bookingAuditLabel(guest, resource?.name, updated.startsAt),
      },
      changes,
      ...(takesUnitAgain && data.force ? { meta: { forced: true } } : {}),
      realtime: { date: dateStrInTz(updated.startsAt) },
    });
  }

  // The two changes a guest has to hear about, while the booking is still to come.
  let guestNotified = false;
  const stillToCome = updated.endsAt > new Date();
  // Confirmed again after a cancellation counts too: the last thing the
  // guest read was that the booking is off.
  const confirmedNow =
    (before.status === "pending" || before.status === "cancelled") && updated.status === "confirmed";
  const cancelledNow = isComing(before) && updated.status === "cancelled";
  // A confirmation taken back (S2CE-1): the guest holds a mail that says the
  // booking is confirmed. It left at once, so the guest is told that it does
  // not hold yet.
  const unconfirmedNow = before.status === "confirmed" && updated.status === "pending";
  if (
    data.notifyGuest !== false &&
    stillToCome &&
    (confirmedNow || cancelledNow || unconfirmedNow) &&
    guest &&
    hasMailAddress(guest)
  ) {
    const restaurant = await loadRestaurantForMail(restaurantId);
    if (restaurant) {
      const name = resource?.name ?? "Aktivität";
      guestNotified = confirmedNow
        ? await sendBookingConfirmedMail(restaurant, name, updated, guest)
        : unconfirmedNow
          ? await sendNotConfirmedEmail({
              kind: "activity",
              restaurantId: restaurant.id,
              to: guest.email,
              guestName: `${guest.firstName} ${guest.lastName}`.trim(),
              restaurantName: restaurant.name,
              restaurantPhone: restaurant.phone,
              restaurantEmail: restaurant.email,
              title: name,
              date: dateStrInTz(updated.startsAt),
              time: `${timeStrInTz(updated.startsAt)}–${timeStrInTz(updated.endsAt)}`,
              partySize: updated.partySize,
              lang: guestLangOf(updated, restaurant.bookingLanguage),
            })
          : await sendBookingCancelledMail(restaurant, name, updated, guest, {
              declined: before.status === "pending",
            });
    }
  }

  // The booking page offers no activity while an event takes the whole
  // house. A booking that is put (back) into such a time is said, not
  // refused, as when staff enter one (LG-08, S2BK-3).
  const warnings: { code: string; message: string }[] = [];
  const holdsNow =
    data.status !== undefined &&
    updated.status !== before.status &&
    (updated.status === "pending" || updated.status === "confirmed");
  if (holdsNow && stillToCome) {
    try {
      const blocks = await loadHouseBlocks(restaurantId, updated.startsAt, updated.endsAt);
      if (inHouseBlock(blocks, updated.startsAt, updated.endsAt)) {
        warnings.push({
          code: "EVENT_WHOLE_HOUSE",
          message: "In dieser Zeit findet eine Veranstaltung statt, die das ganze Haus belegt.",
        });
      }
    } catch (err) {
      console.error("checking the events around a resource booking failed", err);
    }
  }

  return Response.json({ ...updated, guestNotified, warnings });
}

/**
 * Deletes a booking for good. A booking that is still to come (open or
 * confirmed, not over) is a cancellation for the guest: they get the
 * cancellation mail first, unless `?notifyGuest=0` or they have no address.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.bookings.delete");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const notify = !["0", "false"].includes(request.nextUrl.searchParams.get("notifyGuest") ?? "");

  const found = await loadBooking(id, restaurantId);
  if (!found) return apiError("NOT_FOUND", NOT_FOUND);

  const [deleted] = await db
    .delete(resourceBookings)
    .where(and(eq(resourceBookings.id, id), eq(resourceBookings.restaurantId, restaurantId)))
    .returning();
  if (!deleted) return apiError("NOT_FOUND", NOT_FOUND);

  const wasComing = isComing(deleted);
  await recordEvent(ctx, {
    action: "resource.booking.deleted",
    entity: {
      type: "resource_booking",
      id: deleted.id,
      label: bookingAuditLabel(found.guest, found.resource?.name, deleted.startsAt),
    },
    realtime: { date: dateStrInTz(deleted.startsAt) },
  });

  let guestNotified = false;
  if (notify && wasComing && found.guest && hasMailAddress(found.guest)) {
    const restaurant = await loadRestaurantForMail(restaurantId);
    if (restaurant) {
      guestNotified = await sendBookingCancelledMail(
        restaurant,
        found.resource?.name ?? "Aktivität",
        deleted,
        found.guest,
      );
    }
  }

  return Response.json({ success: true, guestNotified });
}
