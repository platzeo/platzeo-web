import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, tables } from "@/lib/db/schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { eventUpdateSchema } from "@/lib/validations";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { apiError, isUniqueViolation, readJson, validationError } from "@/lib/api-errors";
import { eventDateErrors, parseEventInstant } from "@/lib/event-rules";
import { signupDeadlineError } from "@/lib/event-signup-deadline";
import { bookingLock } from "@/lib/availability";
import { dateStrInTz } from "@/lib/dates";
import { keepWaitingSignupMails, queueGuestMail, queueSignupMail, signupSnapshot } from "@/lib/events/mail/guest-queue";
import { deletedOf, guestsOfSignups } from "@/lib/guests/deleted-bookings";
import { recordEvent, diff, touched } from "@/lib/events";
import {
  eventNotFound,
  loadEvent,
  mailableAddress,
  seatUsage,
  slugTaken,
} from "../_lib/shared";
import { holdsMoney } from "@/lib/tickets/cancel";
import { refuseOnline } from "@/lib/tickets/settings";
import { dispatchSignup } from "@/lib/webhooks";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const row = await loadEvent(id, ctx.restaurantId);
  if (!row) return eventNotFound();
  return Response.json(row);
}

/**
 * Changes an event. A new start is told to everybody who is signed up, by
 * mail; `guestsNotified` in the answer says how many. Who paid before gets
 * everything back until the new start (lib/tickets/terms.ts).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  // The row as it was: for the checks across fields and for the audit diff.
  const before = await loadEvent(id, ctx.restaurantId);
  if (!before) return eventNotFound();
  // Called off is final: the guests have been told and paid back.
  if (before.cancelledAt) return apiError("EVENT_OVER");

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = eventUpdateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  // A key that is missing leaves the value as it is.
  const data = parsed.data;
  // An upload of this restaurant or a picture the app ships, nobody else's.
  // What the row holds already may be sent back unchanged.
  if (!mayStorePicture(data.imageUrl, ctx.restaurantId, before.imageUrl)) {
    return validationError({ imageUrl: FOREIGN_IMAGE_MESSAGE });
  }
  const updates: Partial<typeof events.$inferInsert> = { updatedAt: new Date() };

  if (data.title !== undefined) updates.title = data.title;
  if (data.slug !== undefined) updates.slug = data.slug;
  if (data.description !== undefined) updates.description = data.description;
  if (data.imageUrl !== undefined) updates.imageUrl = data.imageUrl?.trim() || null;
  if (data.startsAt !== undefined) updates.startsAt = parseEventInstant(data.startsAt)!;
  if (data.endsAt !== undefined) updates.endsAt = parseEventInstant(data.endsAt)!;
  if (data.published !== undefined) updates.published = data.published;
  if (data.signupEnabled !== undefined) updates.signupEnabled = data.signupEnabled;
  if (data.signupCapacity !== undefined) updates.signupCapacity = data.signupCapacity;
  if (data.signupClosesAt !== undefined)
    updates.signupClosesAt = data.signupClosesAt ? parseEventInstant(data.signupClosesAt) : null;
  if (data.signupPriceCents !== undefined) updates.signupPriceCents = data.signupPriceCents;
  if (data.paymentMode !== undefined) updates.paymentMode = data.paymentMode;
  if (data.refundHours !== undefined) updates.refundHours = data.refundHours;
  if (data.blockEnabled !== undefined) updates.blockEnabled = data.blockEnabled;
  if (data.blockWholeHouse !== undefined) updates.blockWholeHouse = data.blockWholeHouse;
  if (data.blockedTableIds !== undefined) updates.blockedTableIds = data.blockedTableIds;

  // The dates have to fit together after the change, whichever of them the
  // request names. Requests that touch no date are not held up by them: an
  // old event with an odd deadline can still be renamed or hidden.
  if (
    data.startsAt !== undefined ||
    data.endsAt !== undefined ||
    data.signupClosesAt !== undefined
  ) {
    const startsAt = updates.startsAt ?? before.startsAt;
    const signupClosesAt =
      updates.signupClosesAt !== undefined ? updates.signupClosesAt : before.signupClosesAt;
    const errors = eventDateErrors({
      startsAt,
      endsAt: updates.endsAt ?? before.endsAt,
      signupClosesAt,
    });
    // Signing up ends when the event starts, at the latest (V2G-502).
    const lateDeadline = signupDeadlineError(startsAt, signupClosesAt);
    if (lateDeadline && !errors.signupClosesAt) errors.signupClosesAt = lateDeadline;
    if (Object.keys(errors).length > 0) return validationError(errors);
  }

  // Tables an event blocks are stored as references: they must be the
  // caller's own.
  if (!(await belongsToRestaurant(tables, data.blockedTableIds, ctx.restaurantId))) {
    return validationError({ blockedTableIds: "Tisch nicht gefunden" });
  }

  const takesSignups = updates.signupEnabled ?? before.signupEnabled;
  const price = updates.signupPriceCents !== undefined ? updates.signupPriceCents : before.signupPriceCents;
  if (takesSignups) {
    const refused = await refuseOnline(ctx.restaurantId, { paymentMode: updates.paymentMode, cents: price ?? 0, priceField: "signupPriceCents" }, before);
    if (refused) return refused;
  }

  let updated: typeof events.$inferSelect | undefined;
  let guestsNotified = 0;
  try {
    updated = await db.transaction(async (tx) => {
      // Whoever signs up right now does it for the old start or the new one, and in the first case hears of the new one.
      await tx.execute(bookingLock(ctx.restaurantId, before.id, dateStrInTz(before.startsAt)));
      const mine = and(eq(events.id, before.id), eq(events.restaurantId, ctx.restaurantId), isNull(events.cancelledAt));
      const [current] = await tx.select().from(events).where(mine).for("update");
      if (!current) return undefined;
      const moved = updates.startsAt !== undefined && updates.startsAt.getTime() !== current.startsAt.getTime();
      const [row] = await tx
        .update(events)
        .set({ ...updates, ...(moved ? { movedAt: updates.updatedAt } : {}) })
        .where(mine)
        .returning();
      if (moved && row.endsAt > new Date()) {
        const signups = await tx
          .select()
          .from(eventSignups)
          .where(and(eq(eventSignups.eventId, row.id), inArray(eventSignups.status, ["pending", "confirmed"])))
          .orderBy(asc(eventSignups.id));
        for (const signup of signups) {
          // Whoever is still paying gets a confirmation with the new time.
          if (signup.waitingFor === "payment" || !mailableAddress(signup.email)) continue;
          await queueSignupMail(tx, "signup.moved", ctx.restaurantId, row, signup, { previous: current.startsAt, moment: row.updatedAt.toISOString() });
          guestsNotified++;
        }
      }
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err) && updates.slug) {
      return slugTaken(ctx.restaurantId, updates.slug, updates.startsAt ?? before.startsAt);
    }
    throw err;
  }

  if (!updated) return eventNotFound();

  await recordEvent(ctx, {
    action: "event.updated",
    entity: { type: "event", id: updated.id, label: updated.title },
    changes: [
      ...diff(before, updated, [
        "title",
        "slug",
        "startsAt",
        "endsAt",
        "published",
        "signupEnabled",
        "signupCapacity",
        "signupClosesAt",
        "signupPriceCents",
        "paymentMode",
        "refundHours",
        "blockEnabled",
        "blockWholeHouse",
      ]),
      // A long text, an image path and a list of table ids: changed, no values.
      ...touched(before, updated, ["description", "imageUrl", "blockedTableIds"]),
    ],
    ...(guestsNotified > 0 ? { meta: { guestsNotified } } : {}),
  });

  return Response.json({ ...updated, guestsNotified });
}

/**
 * Deleting an event takes its sign-ups with it. While the event has not
 * ended and somebody is still signed up, the first request is refused with
 * the numbers (409 `EVENT_HAS_SIGNUPS`); `?force=1` then deletes and tells
 * every guest with an e-mail address that the event is cancelled. An event
 * that is over, or that nobody is signed up for, is deleted at once.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const event = await loadEvent(id, ctx.restaurantId);
  if (!event) return eventNotFound();

  const force = ["1", "true"].includes(request.nextUrl.searchParams.get("force") ?? "");
  // The event is locked first, so nobody signs up between the count and the
  // delete, and every guest whose sign-up goes has a mail that says so.
  const result = await db.transaction(async (tx) => {
    const mine = and(eq(events.id, event.id), eq(events.restaurantId, ctx.restaurantId));
    const [row] = await tx.select().from(events).where(mine).for("update");
    if (!row) return null;
    const ended = row.endsAt.getTime() <= Date.now();
    const usage = ended ? { signups: 0, persons: 0 } : await seatUsage(row.id, tx);
    if (usage.signups > 0 && !force) return { refused: usage };
    // Their money is given back when the event is called off, and the list of
    // it stays: deleting would take both away.
    if (!ended) {
      const all = await tx.select({ id: eventSignups.id }).from(eventSignups).where(eq(eventSignups.eventId, row.id));
      for (const { id: signupId } of all) if (await holdsMoney(tx, "signup", signupId)) return { paid: true as const, off: row.cancelledAt !== null };
    }

    const guests =
      usage.signups > 0
        ? await tx
            .select()
            .from(eventSignups)
            .where(and(eq(eventSignups.eventId, row.id), sql`${eventSignups.status} != 'cancelled'`))
        : [];
    // The sign-ups are gone when a mail is sent, so each brings what it
    // says; so does one that still waits about a sign-up cancelled before.
    await keepWaitingSignupMails(tx, eq(eventSignups.eventId, row.id));
    const mailable = guests.filter((g) => mailableAddress(g.email));
    for (const guest of mailable) {
      await queueGuestMail(tx, {
        kind: "event.cancelled",
        restaurantId: ctx.restaurantId,
        entityId: guest.id,
        visit: row.startsAt,
        payload: { snapshot: signupSnapshot(guest, row) },
      });
    }
    // Also the cancelled ones and those of an event that is over: their
    // entries in the log name guests as well.
    const gone = deletedOf(await guestsOfSignups(tx, ctx.restaurantId, eq(eventSignups.eventId, row.id)));
    await tx.delete(events).where(mine);
    return { deleted: row, guests, guestsNotified: mailable.length, gone };
  });
  if (!result) return eventNotFound();
  if (result.paid) return apiError(result.off ? "CANCELLED_EVENT_HAS_PAYMENTS" : "EVENT_HAS_PAYMENTS");
  if (result.refused) {
    return apiError("EVENT_HAS_SIGNUPS", { signups: result.refused.signups, persons: result.refused.persons });
  }
  const { deleted, guests, guestsNotified, gone } = result;
  for (const guest of guests) dispatchSignup(ctx.restaurantId, deleted, guest, { ...guest, status: "cancelled" });
  const persons = guests.reduce((sum, g) => sum + g.partySize, 0);

  await recordEvent(ctx, {
    action: "event.deleted",
    entity: { type: "event", id: deleted.id, label: deleted.title },
    ...(guests.length > 0
      ? {
          summary: `Veranstaltung gelöscht: ${deleted.title} (${guests.length} ${
            guests.length === 1 ? "Anmeldung" : "Anmeldungen"
          } mit ${persons} ${persons === 1 ? "Person" : "Personen"} storniert, ${guestsNotified} per E-Mail benachrichtigt)`,
          meta: {
            signupsCancelled: guests.length,
            personsCancelled: persons,
            guestsNotified,
            ...gone,
          },
        }
      : { meta: gone }),
  });

  return Response.json({
    success: true,
    signupsCancelled: guests.length,
    personsCancelled: persons,
    guestsNotified,
  });
}
