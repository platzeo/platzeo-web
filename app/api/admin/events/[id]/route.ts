import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, tables } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { eventUpdateSchema } from "@/lib/validations";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { apiError, isUniqueViolation, readJson, validationError } from "@/lib/api-errors";
import { eventDateErrors, parseEventInstant } from "@/lib/event-rules";
import { signupDeadlineError } from "@/lib/event-signup-deadline";
import { sendEventCancelledEmail } from "@/lib/email/event-notices";
import { guestLangOf } from "@/lib/guest-language";
import { recordEvent, diff, touched } from "@/lib/events";
import {
  eventNotFound,
  loadEvent,
  mailableAddress,
  restaurantForMail,
  seatUsage,
  slugTaken,
} from "../_lib/shared";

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

  let updated: typeof events.$inferSelect | undefined;
  try {
    [updated] = await db
      .update(events)
      .set(updates)
      .where(and(eq(events.id, before.id), eq(events.restaurantId, ctx.restaurantId)))
      .returning();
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
        "blockEnabled",
        "blockWholeHouse",
      ]),
      // A long text, an image path and a list of table ids: changed, no values.
      ...touched(before, updated, ["description", "imageUrl", "blockedTableIds"]),
    ],
  });

  return Response.json(updated);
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
  const ended = event.endsAt.getTime() <= Date.now();
  const usage = ended ? { signups: 0, persons: 0 } : await seatUsage(event.id);

  if (usage.signups > 0 && !force) {
    return apiError("EVENT_HAS_SIGNUPS", {
      signups: usage.signups,
      persons: usage.persons,
    });
  }

  // The guests to tell, read before the rows are gone.
  const guests =
    usage.signups > 0
      ? await db
          .select({
            firstName: eventSignups.firstName,
            lastName: eventSignups.lastName,
            email: eventSignups.email,
            partySize: eventSignups.partySize,
            lang: eventSignups.lang,
          })
          .from(eventSignups)
          .where(and(eq(eventSignups.eventId, event.id), sql`${eventSignups.status} != 'cancelled'`))
      : [];
  const persons = guests.reduce((sum, g) => sum + g.partySize, 0);

  const [deleted] = await db
    .delete(events)
    .where(and(eq(events.id, event.id), eq(events.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return eventNotFound();

  let guestsNotified = 0;
  if (guests.length > 0) {
    const restaurant = await restaurantForMail(ctx.restaurantId);
    const mailable = guests.filter((g) => mailableAddress(g.email));
    // A few at a time: one connection to the mail server per message.
    for (let i = 0; i < mailable.length; i += 5) {
      const sent = await Promise.all(
        mailable.slice(i, i + 5).map((g) =>
          sendEventCancelledEmail({
            to: g.email,
            guestName: `${g.firstName} ${g.lastName}`.trim(),
            restaurantName: restaurant?.name ?? "",
            restaurantPhone: restaurant?.phone,
            restaurantId: ctx.restaurantId,
            restaurantEmail: restaurant?.email,
            eventTitle: deleted.title,
            eventStartsAt: deleted.startsAt,
            eventEndsAt: deleted.endsAt,
            partySize: g.partySize,
            lang: guestLangOf(g, restaurant?.bookingLanguage),
          }).catch((err) => {
            console.error("event cancellation mail failed", err);
            return false;
          }),
        ),
      );
      guestsNotified += sent.filter(Boolean).length;
    }
  }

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
          },
        }
      : {}),
  });

  return Response.json({
    success: true,
    signupsCancelled: guests.length,
    personsCancelled: persons,
    guestsNotified,
  });
}
