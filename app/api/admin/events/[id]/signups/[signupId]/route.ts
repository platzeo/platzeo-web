import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { eventSignups } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { archivedBookingRefusal } from "@/lib/permissions/tenant";
import { eventSignupUpdateSchema } from "@/lib/validations";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { bookingLock } from "@/lib/availability";
import { dateStrInTz } from "@/lib/dates";
import { keepWaitingSignupMails, queueSignupMail } from "@/lib/events/mail/guest-queue";
import { deletedOf, guestsOfSignups } from "@/lib/guests/deleted-bookings";
import { recordEvent, diff, touched, shortGuestName } from "@/lib/events";
import {
  eventNotFound,
  loadEvent,
  mailableAddress,
  seatUsage,
  signupNotFound,
} from "../../../_lib/shared";
import { dispatchSignup } from "@/lib/webhooks";

// Signups carry no restaurant id of their own: the event is loaded with the
// caller's restaurant first, and the signup is then matched by event id.

/** Thrown inside the transaction: the sign-up would go over the capacity. */
class EventFull extends Error {
  constructor(
    /** Persons of the other sign-ups that count. */
    readonly persons: number,
    readonly capacity: number,
    /** Persons this sign-up would bring. */
    readonly partySize: number,
  ) {
    super("event full");
  }
}

// What staff change on a sign-up, plus the number of persons: a guest calls
// and brings two more, or comes alone after all. The bounds are those of a
// sign-up staff enter themselves (eventStaffSignupSchema).
const updateSchema = eventSignupUpdateSchema.extend({
  partySize: z
    .number("Bitte eine Zahl eingeben.")
    .int("Bitte eine ganze Zahl eingeben.")
    .min(1, "Mindestens 1 Person.")
    .max(500, "Höchstens 500 Personen in einer Anmeldung.")
    .optional(),
});

/**
 * Change the status, the number of persons or the note of a sign-up.
 *
 * The guest is told by mail when staff confirm a sign-up that was not
 * confirmed before, when staff cancel it, and when staff set a confirmed
 * one back to open (the confirmation no longer holds); `notifyGuest: false` leaves
 * the mail out, and a sign-up without an address gets none. The answer says
 * so in `guestNotified`.
 *
 * Taking a cancelled sign-up back in counts against the capacity again, and
 * so do more persons on a sign-up that counts: when the seats do not suffice
 * the request is refused (409 `EVENT_FULL` with the numbers) until it says
 * `force: true`. Fewer persons and a cancellation always go through. A
 * changed number of persons sends no mail: staff change it because the
 * guest told them.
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
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  const updates: Partial<typeof eventSignups.$inferInsert> = { updatedAt: new Date() };
  if (data.status !== undefined) updates.status = data.status;
  if (data.notes !== undefined) updates.notes = data.notes;
  if (data.partySize !== undefined) updates.partySize = data.partySize;

  const mine = and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id));

  type Signup = typeof eventSignups.$inferSelect;
  let result: { before: Signup; updated: Signup; guestNotified: boolean } | null;
  try {
    result = await db.transaction(async (tx) => {
      await tx.execute(bookingLock(ctx.restaurantId, event.id, dateStrInTz(event.startsAt)));

      // The row as it was, for the capacity check and the audit diff.
      const [before] = await tx.select().from(eventSignups).where(mine).limit(1);
      if (!before) return null;

      // Persons this sign-up takes of the capacity, before and after. A
      // cancelled one takes none.
      const countedBefore = before.status === "cancelled" ? 0 : before.partySize;
      const countedAfter =
        (data.status ?? before.status) === "cancelled" ? 0 : (data.partySize ?? before.partySize);
      if (countedAfter > countedBefore && event.signupCapacity != null && !data.force) {
        const { persons } = await seatUsage(event.id, tx);
        const others = persons - countedBefore;
        if (others + countedAfter > event.signupCapacity) {
          throw new EventFull(others, event.signupCapacity, countedAfter);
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
          changes: [...diff(before, updated, ["status", "partySize"]), ...touched(before, updated, ["notes"])],
        },
        tx,
      );

      // Confirmed, cancelled, or a confirmation taken back (S2CE-1): the
      // guest holds a mail that says otherwise and is told.
      const mail =
        before.status === updated.status || data.notifyGuest === false || !mailableAddress(updated.email)
          ? null
          : updated.status === "confirmed"
            ? "signup.confirmed"
            : updated.status === "cancelled"
              ? "signup.removed"
              : before.status === "confirmed"
                ? "signup.unconfirmed"
                : null;
      if (mail) await queueSignupMail(tx, mail, ctx.restaurantId, event, updated);
      return { before, updated, guestNotified: mail !== null };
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
  dispatchSignup(ctx.restaurantId, event, result.before, result.updated);
  return Response.json({ ...result.updated, guestNotified: result.guestNotified });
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

  const mine = and(eq(eventSignups.id, signupId), eq(eventSignups.eventId, event.id));
  const deleted = await db.transaction(async (tx) => {
    const meta = deletedOf(await guestsOfSignups(tx, ctx.restaurantId, mine));
    // Cancelled a moment ago, and the mail about it still waits.
    await keepWaitingSignupMails(tx, eq(eventSignups.id, signupId));
    const [row] = await tx.delete(eventSignups).where(mine).returning();
    if (row) {
      await recordEvent(
        ctx,
        {
          action: "event.signup.deleted",
          entity: { type: "event_signup", id: row.id, label: `${shortGuestName(row)}, ${event.title}` },
          meta,
        },
        tx,
      );
    }
    return row;
  });

  if (!deleted) return signupNotFound();
  if (event.endsAt > new Date()) dispatchSignup(ctx.restaurantId, event, deleted, { ...deleted, status: "cancelled" });

  return Response.json({ success: true });
}
