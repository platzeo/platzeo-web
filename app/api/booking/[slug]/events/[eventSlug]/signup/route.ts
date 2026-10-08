import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { eventSignupSchema, zodFieldErrors } from "@/lib/validations";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { sendEventSignupConfirmedEmail } from "@/lib/email";
import { dateStrInTz } from "@/lib/dates";
import { BookingConflictError, bookingLock } from "@/lib/availability";
import { bookingErrorResponse, resolveBookingLang } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { recordEvent, initial, shortGuestName } from "@/lib/events";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; eventSlug: string }> },
) {
  const { slug, eventSlug } = await params;

  const ip = clientIp(request);
  const rl = await rateLimitDb(`event-signup:ip:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, "de", undefined, {
      ...CORS,
      "Retry-After": String(rl.retryAfter),
    });
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de", undefined, CORS);
  }
  const lang = resolveBookingLang(restaurant.bookingLanguage);

  // Event signups are not counted against the quota, but they follow every
  // pause state (platform lock, paused or ended subscription, restaurant limit).
  const gate = await loadBookingGate(restaurant);
  if (!gate.extras.open) {
    return bookingErrorResponse("BOOKING_DISABLED", 403, lang, undefined, CORS);
  }

  const [event] = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.restaurantId, restaurant.id),
        eq(events.slug, eventSlug),
        eq(events.published, true),
      ),
    )
    .limit(1);

  if (!event) {
    return bookingErrorResponse("EVENT_NOT_FOUND", 404, lang, undefined, CORS);
  }

  if (!event.signupEnabled) {
    return bookingErrorResponse("EVENT_SIGNUP_DISABLED", 400, lang, undefined, CORS);
  }

  const now = new Date();
  const closesAt = event.signupClosesAt ?? event.startsAt;
  if (closesAt <= now) {
    return bookingErrorResponse("EVENT_SIGNUP_CLOSED", 400, lang, undefined, CORS);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  }
  const parsed = eventSignupSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, CORS, {
      errors: zodFieldErrors(parsed.error),
    });
  }
  const data = parsed.data;
  const partySize = data.partySize ?? 1;
  const email = data.email.trim().toLowerCase();

  let signup: typeof eventSignups.$inferSelect;
  try {
    signup = await db.transaction(async (tx) => {
      // Serialise signups per event so the capacity check + insert cannot
      // race with another guest signing up for the last seats.
      await tx.execute(
        bookingLock(restaurant.id, event.id, dateStrInTz(event.startsAt)),
      );

      if (event.signupCapacity != null) {
        const [{ count }] = await tx
          .select({
            count: sql<number>`COALESCE(SUM(${eventSignups.partySize}), 0)::int`,
          })
          .from(eventSignups)
          .where(
            and(
              eq(eventSignups.eventId, event.id),
              sql`${eventSignups.status} != 'cancelled'`,
            ),
          );
        if (count + partySize > event.signupCapacity) {
          throw BookingConflictError.code("EVENT_SOLD_OUT", lang);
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
          partySize,
          notes: data.notes ?? null,
          status: "confirmed",
        })
        .returning();
      await recordEvent(
        { guest: { firstName: row.firstName, lastName: row.lastName } },
        {
          action: "event.signup.created",
          restaurantId: restaurant.id,
          organisationId: restaurant.orgId,
          entity: {
            type: "event_signup",
            id: row.id,
            label: `${shortGuestName(row)}, ${event.title}`,
          },
          changes: initial(row, ["partySize", "status"]),
        },
        tx,
      );
      return row;
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return bookingErrorResponse(err.code, err.status, lang, err.params, CORS);
    }
    throw err;
  }

  // Best-effort confirmation email — failures should not break the signup.
  void sendEventSignupConfirmedEmail({
    to: signup.email,
    guestName: `${signup.firstName} ${signup.lastName}`,
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    eventTitle: event.title,
    eventStartsAt: event.startsAt,
    partySize,
    lang,
  }).catch((err) => {
    console.error("event signup mail failed", err);
  });

  return Response.json(
    {
      success: true,
      signup: {
        id: signup.id,
        firstName: signup.firstName,
        lastName: signup.lastName,
        partySize: signup.partySize,
        status: signup.status,
      },
    },
    { headers: CORS },
  );
}
