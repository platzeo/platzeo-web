import { hasNulByte } from "@/lib/api-errors";
import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { eventSignupSchema } from "@/lib/validations";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { sendEventSignupConfirmedEmail } from "@/lib/email";
import { dateStrInTz } from "@/lib/dates";
import { BookingConflictError, bookingLock, restaurantIsLive } from "@/lib/availability";
import { bookingErrorResponse, bookingFieldErrors, resolveBookingLang } from "@/lib/booking-errors";
import { eventSignupManageUrl } from "@/lib/manage-links";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { loadBookingGate } from "@/lib/billing/gate";
import { recordEvent, initial, shortGuestName } from "@/lib/events";
import { signupClosesAtOf } from "@/lib/event-signup-deadline";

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
  // The restaurant's language until the form has said its own (below).
  let lang = resolveBookingLang(restaurant.bookingLanguage);

  // Event signups are not counted against the quota, but they follow every
  // pause state (platform lock, paused or ended subscription, restaurant limit).
  const gate = await loadBookingGate(restaurant);
  if (!restaurantIsLive(restaurant) || !gate.extras.open) {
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
  // The deadline, and the start at the latest (V2G-502).
  const closesAt = signupClosesAtOf(event);
  if (closesAt <= now) {
    return bookingErrorResponse("EVENT_SIGNUP_CLOSED", 400, lang, undefined, CORS);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  }
  // A NUL byte in a name or a note: the database would answer with an error.
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, lang, undefined, CORS);
  const parsed = eventSignupSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse(
      "VALIDATION_FAILED",
      400,
      lang,
      undefined,
      CORS,
      bookingFieldErrors(parsed.error, lang),
    );
  }
  const data = parsed.data;
  // The language the guest saw the form in (`/embed?lang=en` on a German
  // restaurant): the errors from here on and the mail are in it, and the
  // sign-up keeps it for every later mail. Not sent: the restaurant's.
  const formLang = data.lang ?? null;
  lang = formLang ?? lang;
  const partySize = data.partySize ?? 1;
  const email = data.email.trim().toLowerCase();

  // One sign-up is one party, as large as the restaurant takes online. A
  // single request for 50 seats used to book a whole event out.
  if (partySize > restaurant.maxPartySize) {
    return bookingErrorResponse(
      "PARTY_SIZE_TOO_LARGE",
      400,
      lang,
      { max: restaurant.maxPartySize },
      CORS,
    );
  }

  let signup: typeof eventSignups.$inferSelect;
  let repeated = false;
  try {
    signup = await db.transaction(async (tx) => {
      // Serialise signups per event so the capacity check + insert cannot
      // race with another guest signing up for the last seats.
      await tx.execute(
        bookingLock(restaurant.id, event.id, dateStrInTz(event.startsAt)),
      );

      // One sign-up per address and event. A second one changes nothing and
      // is answered like the first, so nobody learns from the answer who is
      // coming. The address gets a mail that says what stands (see below).
      const [existing] = await tx
        .select()
        .from(eventSignups)
        .where(
          and(
            eq(eventSignups.eventId, event.id),
            eq(eventSignups.email, email),
            sql`${eventSignups.status} != 'cancelled'`,
          ),
        )
        .limit(1);
      if (existing) {
        repeated = true;
        return existing;
      }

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
        const seats = event.signupCapacity - count;
        if (seats <= 0) {
          throw BookingConflictError.code("EVENT_SOLD_OUT", lang);
        }
        if (partySize > seats) {
          throw BookingConflictError.code("EVENT_NOT_ENOUGH_SEATS", lang, { seats });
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
          lang: formLang,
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

  // A repeated sign-up: the mail tells the address that the first one stands
  // unchanged (the answer below cannot, it must not tell a stranger who is
  // coming). At most one such mail per sign-up and hour: every repeat used
  // to send one, so anyone could fill a guest's inbox (S2GU-02).
  const sendMail = !repeated || (await rateLimitDb(`event-signup:again:${signup.id}`, 1, 3_600_000)).ok;

  // Best-effort confirmation email — failures should not break the signup.
  if (sendMail) void sendEventSignupConfirmedEmail({
    to: signup.email,
    guestName: `${signup.firstName} ${signup.lastName}`,
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
    eventTitle: event.title,
    eventStartsAt: event.startsAt,
    eventEndsAt: event.endsAt,
    partySize: signup.partySize,
    priceCents: event.signupPriceCents,
    // A repeated sign-up is answered in the language of this request, else
    // in the one the sign-up was made in.
    manageUrl: withGuestLang(eventSignupManageUrl(slug, signup.id), { lang: formLang ?? signup.lang }),
    lang: formLang ?? guestLangOf(signup, restaurant.bookingLanguage),
    repeated,
  }).catch((err) => {
    console.error("event signup mail failed", err);
  });

  return Response.json(
    {
      success: true,
      // What the caller sent. A repeated sign-up gets the same shape and
      // nothing that is stored for the address; what is stored stands in
      // the mail, which only the address reads.
      signup: {
        id: repeated ? null : signup.id,
        firstName: data.firstName,
        lastName: data.lastName,
        partySize,
        status: "confirmed",
      },
    },
    { headers: CORS },
  );
}
