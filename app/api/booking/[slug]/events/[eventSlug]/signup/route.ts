import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { eventSignupSchema, zodFieldErrors } from "@/lib/validations";
import { clientIp, rateLimit } from "@/lib/security";
import { sendEventSignupConfirmedEmail } from "@/lib/email";
import { dateStrInTz } from "@/lib/dates";
import { BookingConflictError, bookingLock } from "@/lib/availability";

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
  const rl = rateLimit(`event-signup:ip:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfter), ...CORS },
      },
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return Response.json(
      { error: "Restaurant nicht gefunden" },
      { status: 404, headers: CORS },
    );
  }

  if (restaurant.status === "suspended") {
    return Response.json(
      { error: "Anmeldung für diese Veranstaltung nicht möglich" },
      { status: 403, headers: CORS },
    );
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
    return Response.json(
      { error: "Veranstaltung nicht gefunden" },
      { status: 404, headers: CORS },
    );
  }

  if (!event.signupEnabled) {
    return Response.json(
      { error: "Anmeldung für diese Veranstaltung nicht möglich" },
      { status: 400, headers: CORS },
    );
  }

  const now = new Date();
  const closesAt = event.signupClosesAt ?? event.startsAt;
  if (closesAt <= now) {
    return Response.json(
      { error: "Anmeldeschluss bereits erreicht" },
      { status: 400, headers: CORS },
    );
  }

  const body = await request.json();
  const parsed = eventSignupSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400, headers: CORS },
    );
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
          throw new BookingConflictError("Veranstaltung ist ausgebucht");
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
      return row;
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return Response.json({ error: err.message }, { status: err.status, headers: CORS });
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
