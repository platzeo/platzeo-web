import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { eventSignups } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { archivedBookingRefusal } from "@/lib/permissions/tenant";
import { eventStaffSignupSchema } from "@/lib/validations";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { bookingLock } from "@/lib/availability";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, initial, shortGuestName } from "@/lib/events";
import { queueSignupMail } from "@/lib/events/mail/guest-queue";
import { eventNotFound, loadEvent, mailableAddress, seatUsage } from "../../_lib/shared";
import { withPayments } from "@/lib/payments/summary";
import { dispatchSignup } from "@/lib/webhooks";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.signups.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  // Ensure the event belongs to the caller's restaurant.
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return eventNotFound();

  const rows = await db
    .select()
    .from(eventSignups)
    .where(eq(eventSignups.eventId, event.id))
    .orderBy(eventSignups.createdAt);

  // Who is still paying is on the list: the places are taken.
  return Response.json(await withPayments(rows, "signup"));
}

/** Thrown inside the transaction when the party does not fit any more. */
class EventFull extends Error {
  constructor(
    readonly persons: number,
    readonly capacity: number,
  ) {
    super("event full");
  }
}

/**
 * Staff enter a sign-up themselves (taken by phone or at the counter). It is
 * stored like a sign-up from the booking page: a row of its own, no guest
 * record, status "confirmed". It counts against the capacity; a party that
 * does not fit is refused with the free seats (409 `EVENT_FULL`) until the
 * request says `force: true`, because staff may know better. With an e-mail
 * address the guest gets the usual confirmation unless `notifyGuest` is false.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;
  // An archived restaurant takes no new sign-up; the ones it has can still
  // be changed and cancelled (the PUT next door).
  const archived = archivedBookingRefusal(ctx.restaurant);
  if (archived) return archived;

  const { id } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return eventNotFound();

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = eventStaffSignupSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  const email = (data.email ?? "").toLowerCase();

  const notify = data.notifyGuest !== false && mailableAddress(email) !== null;

  let signup: typeof eventSignups.$inferSelect;
  try {
    signup = await db.transaction(async (tx) => {
      // One after the other per event, like the sign-ups from the booking
      // page, so two entries cannot both take the last seats.
      await tx.execute(bookingLock(ctx.restaurantId, event.id, dateStrInTz(event.startsAt)));

      if (event.signupCapacity != null && !data.force) {
        const { persons } = await seatUsage(event.id, tx);
        if (persons + data.partySize > event.signupCapacity) {
          throw new EventFull(persons, event.signupCapacity);
        }
      }

      const [row] = await tx
        .insert(eventSignups)
        .values({
          eventId: event.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone: data.phone ?? "",
          partySize: data.partySize,
          notes: data.notes?.trim() || null,
          status: "confirmed",
        })
        .returning();

      await recordEvent(
        ctx,
        {
          action: "event.signup.created",
          entity: {
            type: "event_signup",
            id: row.id,
            label: `${shortGuestName(row)}, ${event.title}`,
          },
          summary: `Anmeldung eingetragen: ${shortGuestName(row)}, ${event.title}`,
          changes: initial(row, ["partySize", "status"]),
          meta: { source: "staff" },
        },
        tx,
      );
      if (notify) await queueSignupMail(tx, "signup.confirmed", ctx.restaurantId, event, row);
      return row;
    });
  } catch (err) {
    if (err instanceof EventFull) {
      const seats = Math.max(0, err.capacity - err.persons);
      return apiError("EVENT_FULL", {
        error:
          seats === 0
            ? "Diese Veranstaltung ist ausgebucht."
            : seats === 1
              ? "Es ist nur noch 1 Platz frei."
              : `Es sind nur noch ${seats} Plätze frei.`,
        seats,
        persons: err.persons,
        capacity: err.capacity,
      });
    }
    throw err;
  }

  dispatchSignup(ctx.restaurantId, event, null, signup);
  return Response.json({ ...signup, guestNotified: notify }, { status: 201 });
}
