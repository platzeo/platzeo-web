import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { archivedBookingRefusal } from "@/lib/permissions/tenant";
import { eventSignupUpdateSchema } from "@/lib/validations";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { bookingLock } from "@/lib/availability";
import { dateStrInTz } from "@/lib/dates";
import { sendEventSignupCancelledByRestaurantEmail } from "@/lib/email/event-notices";
import { guestLangOf } from "@/lib/guest-language";
import { recordEvent, diff, touched, shortGuestName } from "@/lib/events";
import {
  eventNotFound,
  loadEvent,
  mailableAddress,
  restaurantForMail,
  seatUsage,
  sendSignupConfirmation,
  signupNotFound,
} from "../../../_lib/shared";

// Signups carry no restaurant id of their own: the event is loaded with the
// caller's restaurant first, and the signup is then matched by event id.

/** Thrown inside the transaction: the sign-up would go over the capacity. */
class EventFull extends Error {
  constructor(
    readonly persons: number,
    readonly capacity: number,
    readonly partySize: number,
  ) {
    super("event full");
  }
}

/**
 * Change the status or the note of a sign-up.
 *
 * The guest is told by mail when staff confirm a sign-up that was not
 * confirmed before, and when staff cancel it; `notifyGuest: false` leaves
 * the mail out, and a sign-up without an address gets none. The answer says
 * so in `guestNotified`.
 *
 * Taking a cancelled sign-up back in counts against the capacity again: when
 * the seats do not suffice the request is refused (409 `EVENT_FULL` with the
 * numbers) until it says `force: true`.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; signupId: string }> },
) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;

  const { id, signupId } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return eventNotFound();
  if (!isUuid(signupId)) return signupNotFound();

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = eventSignupUpdateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  const updates: Partial<typeof eventSignups.$inferInsert> = { updatedAt: new Date() };
  if (data.status !== undefined) updates.status = data.status;
  if (data.notes !== undefined) updates.notes = data.notes;

  const mine = and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id));

  let result: { before: typeof eventSignups.$inferSelect; updated: typeof eventSignups.$inferSelect } | null;
  try {
    result = await db.transaction(async (tx) => {
      await tx.execute(bookingLock(ctx.restaurantId, event.id, dateStrInTz(event.startsAt)));

      // The row as it was, for the capacity check and the audit diff.
      const [before] = await tx.select().from(eventSignups).where(mine).limit(1);
      if (!before) return null;

      const comesBack =
        before.status === "cancelled" && data.status !== undefined && data.status !== "cancelled";
      if (comesBack && event.signupCapacity != null && !data.force) {
        const { persons } = await seatUsage(event.id, tx);
        if (persons + before.partySize > event.signupCapacity) {
          throw new EventFull(persons, event.signupCapacity, before.partySize);
        }
      }

      const [updated] = await tx.update(eventSignups).set(updates).where(mine).returning();
      if (!updated) return null;

      await recordEvent(
        ctx,
        {
          action: "event.signup.updated",
          entity: {
            type: "event_signup",
            id: updated.id,
            label: `${shortGuestName(updated)}, ${event.title}`,
          },
          // Notes can hold personal data: that they changed is recorded, not what they say.
          changes: [...diff(before, updated, ["status"]), ...touched(before, updated, ["notes"])],
        },
        tx,
      );
      return { before, updated };
    });
  } catch (err) {
    if (err instanceof EventFull) {
      const total = err.persons + err.partySize;
      return apiError("EVENT_FULL", {
        error: `Mit dieser Anmeldung sind es ${total} von ${err.capacity} Plätzen.`,
        seats: Math.max(0, err.capacity - err.persons),
        persons: err.persons,
        partySize: err.partySize,
        capacity: err.capacity,
      });
    }
    throw err;
  }

  if (!result) return signupNotFound();
  const { before, updated } = result;

  let guestNotified = false;
  const statusChanged = before.status !== updated.status;
  if (statusChanged && data.notifyGuest !== false) {
    if (updated.status === "confirmed") {
      guestNotified = await sendSignupConfirmation(ctx.restaurantId, event, updated);
    } else if (updated.status === "cancelled") {
      const to = mailableAddress(updated.email);
      if (to) {
        const restaurant = await restaurantForMail(ctx.restaurantId);
        guestNotified = await sendEventSignupCancelledByRestaurantEmail({
          to,
          guestName: `${updated.firstName} ${updated.lastName}`.trim(),
          restaurantName: restaurant?.name ?? "",
          restaurantPhone: restaurant?.phone,
          restaurantId: ctx.restaurantId,
          restaurantEmail: restaurant?.email,
          eventTitle: event.title,
          eventStartsAt: event.startsAt,
          partySize: updated.partySize,
          lang: guestLangOf(updated, restaurant?.bookingLanguage),
        }).catch((err) => {
          // The change stands; the answer says that no mail went out.
          console.error("event signup status mail failed", err);
          return false;
        });
      }
    }
  }

  return Response.json({ ...updated, guestNotified });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; signupId: string }> },
) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;
  // Nothing is deleted from an archived restaurant; a sign-up is cancelled
  // there (PUT), which also tells the guest.
  const archived = archivedBookingRefusal(ctx.restaurant);
  if (archived) return archived;

  const { id, signupId } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return eventNotFound();
  if (!isUuid(signupId)) return signupNotFound();

  const [deleted] = await db
    .delete(eventSignups)
    .where(and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id)))
    .returning();

  if (!deleted) return signupNotFound();

  await recordEvent(ctx, {
    action: "event.signup.deleted",
    entity: {
      type: "event_signup",
      id: deleted.id,
      label: `${shortGuestName(deleted)}, ${event.title}`,
    },
  });

  return Response.json({ success: true });
}
