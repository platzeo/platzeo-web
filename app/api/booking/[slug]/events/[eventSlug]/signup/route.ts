import { hasNulByte } from "@/lib/api-errors";
import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { eventSignupSchema } from "@/lib/validations";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { queueSignupMail } from "@/lib/events/mail/guest-queue";
import { dateStrInTz } from "@/lib/dates";
import { BookingConflictError, bookingLock, restaurantIsLive } from "@/lib/availability";
import { bookingErrorResponse, bookingFieldErrors, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { loadBookingGate } from "@/lib/billing/gate";
import { recordEvent, initial, shortGuestName } from "@/lib/events";
import { signupClosesAtOf } from "@/lib/event-signup-deadline";
import { dispatchSignup } from "@/lib/webhooks";
import { accountForPayment } from "@/lib/payments/account";
import { accountStillThere, guestPayment, openPayment, paymentFromSameBrowser } from "@/lib/payments/booking";
import { paymentsConfigured } from "@/lib/payments/config";
import { bookingLink, type PaymentLink } from "@/lib/payments/token";
import { isSmallBusiness } from "@/lib/tickets/settings";
import { ticketTerms } from "@/lib/tickets/terms";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/**
 * No answer that depends on the list of an event leaves sooner than this. A
 * repeated sign-up writes nothing and would otherwise come back a few
 * milliseconds earlier than a first one, which tells as much as a different
 * body (S2CD-1).
 */
const ANSWER_FLOOR_MS = 250;

async function notBefore(startedAt: number) {
  const rest = ANSWER_FLOOR_MS - (Date.now() - startedAt);
  if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; eventSlug: string }> },
) {
  const { slug, eventSlug } = await params;
  // The language the caller asked for (`?lang=en`), else the restaurant's.
  const requested = requestedBookingLang(request);

  const ip = clientIp(request);
  const rl = await rateLimitDb(`event-signup:ip:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, {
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
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de", undefined, CORS);
  }
  // The restaurant's language until the form has said its own (below).
  let lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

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
  const formLang = data.lang ?? requested ?? null;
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

  // Paid with the sign-up: only while the restaurant's account takes money.
  const online = event.paymentMode === "online" && !!event.signupPriceCents;
  const { account, usable } = online && paymentsConfigured() ? await accountForPayment(restaurant.orgId) : { account: null, usable: false };
  if (online && !usable) return bookingErrorResponse("TICKETS_UNAVAILABLE", 409, lang, undefined, CORS);

  const startedAt = Date.now();
  let paymentLink: PaymentLink | null = null;
  let signup: typeof eventSignups.$inferSelect;
  let repeated = false;
  // What a first sign-up of this size would be told now. A repeated one gets
  // the same answer, so a full event does not tell who is on its list.
  let conflict: BookingConflictError | null = null;
  try {
    signup = await db.transaction(async (tx) => {
      // Serialise signups per event so the capacity check + insert cannot
      // race with another guest signing up for the last seats.
      await tx.execute(
        bookingLock(restaurant.id, event.id, dateStrInTz(event.startsAt)),
      );
      // As it is now: it may have been called off or changed meanwhile.
      const [current] = await tx.select().from(events).where(eq(events.id, event.id));
      if (!current?.published || current.cancelledAt || current.paymentMode !== event.paymentMode) {
        throw BookingConflictError.code("EVENT_SIGNUP_CLOSED", lang);
      }

      // One sign-up per address and event. A second one changes nothing and
      // is answered like a first one would be at this moment, in status,
      // body and time, so nobody learns from the answer who is coming. The
      // address gets a mail that says what stands (see below).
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

      if (current.signupCapacity != null) {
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
        const seats = current.signupCapacity - count;
        if (seats <= 0) {
          conflict = BookingConflictError.code("EVENT_SOLD_OUT", lang);
        } else if (partySize > seats) {
          conflict = BookingConflictError.code("EVENT_NOT_ENOUGH_SEATS", lang, { seats });
        }
      }

      if (existing) {
        repeated = true;
        return existing;
      }
      if (conflict) throw conflict;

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
          ...(online ? { status: "pending", waitingFor: "payment" } : { status: "confirmed" }),
          lang: formLang,
        })
        .returning();
      if (online) {
        // Disconnected in this very moment.
        if (!account || !(await accountStillThere(tx, account))) throw BookingConflictError.code("TICKETS_UNAVAILABLE", lang);
        const centsPerPerson = current.signupPriceCents!;
        const terms = ticketTerms(
          { title: current.title, start: current.startsAt, refundHours: current.refundHours, partySize, cents: centsPerPerson * partySize, centsPerPerson, activity: false, smallBusiness: await isSmallBusiness(restaurant.orgId, tx), lang },
          now,
        );
        paymentLink = await openPayment(tx, {
          restaurantId: restaurant.id,
          subject: { type: "signup", id: row.id },
          guestId: null,
          terms,
          account,
          usable: true,
          browserKey: data.browserKey,
          now,
        });
      }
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
          // The restaurant hears of it when it is paid (lib/tickets/settle.ts).
          ...(online ? { summary: `Anmeldung angelegt, wartet auf die Zahlung: ${shortGuestName(row)}, ${event.title}`, mail: null } : {}),
        },
        tx,
      );
      if (!online) await queueSignupMail(tx, "signup.confirmed", restaurant.id, event, row);
      return row;
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      await notBefore(startedAt);
      return bookingErrorResponse(err.code, err.status, lang, err.params, CORS);
    }
    throw err;
  }

  const answer = {
    success: true,
    signup: { id: signup.id, firstName: data.firstName, lastName: data.lastName, partySize },
  };
  const link = paymentLink as PaymentLink | null;
  if (link) {
    const payment = await guestPayment(link, slug);
    await notBefore(startedAt);
    return Response.json({ ...answer, signup: { ...answer.signup, status: "pending" }, payment }, { headers: CORS });
  }
  if (online) {
    // The browser that made it goes on with its payment, everybody else is
    // told to look into the mailbox, whatever stands there.
    const own = await paymentFromSameBrowser(signup.id, data.browserKey, "signup");
    const payment = own && (await guestPayment(bookingLink(own), slug));
    if (payment) {
      await notBefore(startedAt);
      return Response.json({ ...answer, signup: { ...answer.signup, status: payment.reservation.status }, payment }, { headers: CORS });
    }
  }
  if (!repeated) dispatchSignup(restaurant.id, event, null, signup, "guest");

  // A repeated sign-up: the mail tells the address that the first one stands
  // unchanged (the answer below cannot, it must not tell a stranger who is
  // coming). At most one such mail per sign-up and hour: every repeat used
  // to send one, so anyone could fill a guest's inbox (S2GU-02). Nothing of
  // this is awaited: the answer must not wait for what only a repeat does.
  if (repeated) {
    void (async () => {
      if (!(await rateLimitDb(`event-signup:again:${signup.id}`, 1, 3_600_000)).ok) return;
      // In the language of this request, else in the one the sign-up was made in.
      const kind = signup.waitingFor === "payment" ? "signup.pay" : "signup.confirmed";
      await queueSignupMail(db, kind, restaurant.id, event, signup, { lang: formLang, repeated: true });
    })().catch((err) => {
      console.error("repeated event sign-up mail failed", err);
    });
  }

  await notBefore(startedAt);
  // A repeat on an event that has no room for this party: what a stranger
  // would be told. The mail above says that the sign-up stands.
  const full = conflict as BookingConflictError | null;
  if (full) return bookingErrorResponse(full.code, full.status, lang, full.params, CORS);

  if (online) return Response.json({ ...answer, signup: { ...answer.signup, status: "pending" }, repeated: true }, { headers: CORS });
  return Response.json(
    {
      ...answer,
      // What the caller sent, and the id of the sign-up that stands for the
      // address: a random uuid in both cases, which opens nothing without a
      // staff login (the manage link is signed and only in the mail). A
      // repeat used to answer `id: null` and told so who was on the list
      // (S2CD-1). Party size and names stored for the address stay in the
      // mail, which only the address reads.
      signup: { ...answer.signup, status: "confirmed" },
    },
    { headers: CORS },
  );
}
