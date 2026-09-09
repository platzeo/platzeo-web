import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  reservations,
  resources,
  resourceBookings,
  resourceBookingManageTokens,
  resourceBlocks,
} from "@/lib/db/schema";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import {
  resourceBookingPublicSchema,
  zodFieldErrors,
} from "@/lib/validations";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
  rateLimit,
} from "@/lib/security";
import { computeResourcePriceCents } from "@/lib/resource-pricing";
import { sendResourceBookingConfirmedEmail } from "@/lib/email";
import { dateStrInTz } from "@/lib/dates";
import {
  BookingConflictError,
  bookingLock,
  checkResourceAdvance,
  countResourceConflicts,
  resourceBlockConflicts,
} from "@/lib/availability";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const ADVANCE_MESSAGES = {
  date_past: "Der gewählte Zeitpunkt liegt in der Vergangenheit",
  too_far_ahead: "Der gewählte Zeitpunkt liegt zu weit in der Zukunft",
  too_soon: "Der gewählte Zeitpunkt liegt zu kurzfristig",
} as const;

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  const ip = clientIp(request);
  const rl = rateLimit(`resource-book:ip:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfter), ...CORS },
      },
    );
  }

  const body = await request.json();
  const parsed = resourceBookingPublicSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400, headers: CORS },
    );
  }
  const data = parsed.data;
  const startsAt = new Date(data.startsAt);
  const endsAt = new Date(data.endsAt);
  if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) {
    return Response.json(
      { error: "Ungültiger Zeitraum" },
      { status: 400, headers: CORS },
    );
  }
  const candidate = { startsAt, endsAt };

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
      { error: "Online-Buchungen sind derzeit nicht möglich" },
      { status: 403, headers: CORS },
    );
  }

  const [resource] = await db
    .select()
    .from(resources)
    .where(
      and(
        eq(resources.id, data.resourceId),
        eq(resources.restaurantId, restaurant.id),
        eq(resources.isActive, true),
        eq(resources.isOnlineBookable, true),
      ),
    )
    .limit(1);
  if (!resource) {
    return Response.json(
      { error: "Aktivität nicht verfügbar" },
      { status: 404, headers: CORS },
    );
  }

  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60000);
  if (
    durationMinutes < resource.minDurationMinutes ||
    durationMinutes > resource.maxDurationMinutes
  ) {
    return Response.json(
      {
        error: `Dauer muss zwischen ${resource.minDurationMinutes} und ${resource.maxDurationMinutes} Minuten liegen`,
      },
      { status: 400, headers: CORS },
    );
  }
  if (data.partySize > resource.maxPartySize) {
    return Response.json(
      { error: `Maximal ${resource.maxPartySize} Personen` },
      { status: 400, headers: CORS },
    );
  }

  const now = new Date();
  const advanceReason = checkResourceAdvance(resource, startsAt, now);
  if (advanceReason) {
    return Response.json(
      { error: ADVANCE_MESSAGES[advanceReason] },
      { status: 400, headers: CORS },
    );
  }

  // A linked table reservation must belong to this restaurant.
  const linkedReservationId = data.linkedReservationId ?? null;
  if (linkedReservationId) {
    const [linked] = await db
      .select({ id: reservations.id })
      .from(reservations)
      .where(
        and(
          eq(reservations.id, linkedReservationId),
          eq(reservations.restaurantId, restaurant.id),
        ),
      )
      .limit(1);
    if (!linked) {
      return Response.json(
        { error: "Ungültige verknüpfte Reservierung" },
        { status: 400, headers: CORS },
      );
    }
  }

  const email = data.email.trim().toLowerCase();
  const quantity = Math.max(1, resource.quantity);
  const bufferMs = resource.bufferMinutes * 60_000;

  const priceCents = computeResourcePriceCents({
    priceMode: resource.priceMode,
    priceCents: resource.priceCents,
    durationMinutes,
    partySize: data.partySize,
  });

  const status =
    resource.confirmationMode === "request" ? "pending" : "confirmed";

  const manageToken = generateSecureToken(32);

  let created: {
    booking: typeof resourceBookings.$inferSelect;
    guest: typeof guests.$inferSelect;
  };

  try {
    created = await db.transaction(async (tx) => {
      // Serialise bookings per resource + day so the unit count below and
      // the insert are atomic.
      await tx.execute(
        bookingLock(restaurant.id, resource.id, dateStrInTz(startsAt)),
      );

      // Candidate rows from a slightly wider window; the exact overlap
      // semantics (buffer after both bookings, strict comparison) live in
      // lib/availability so the public slots endpoint agrees with us.
      const overlapWindowStart = new Date(startsAt.getTime() - bufferMs);
      const overlapWindowEnd = new Date(endsAt.getTime() + bufferMs);
      const nearbyBookings = await tx
        .select({
          startsAt: resourceBookings.startsAt,
          endsAt: resourceBookings.endsAt,
        })
        .from(resourceBookings)
        .where(
          and(
            eq(resourceBookings.resourceId, resource.id),
            sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
            lt(resourceBookings.startsAt, overlapWindowEnd),
            gt(resourceBookings.endsAt, overlapWindowStart),
          ),
        );
      if (countResourceConflicts(nearbyBookings, candidate, resource.bufferMinutes) >= quantity) {
        throw new BookingConflictError("Dieser Zeitraum ist bereits belegt");
      }

      const nearbyBlocks = await tx
        .select({ startsAt: resourceBlocks.startsAt, endsAt: resourceBlocks.endsAt })
        .from(resourceBlocks)
        .where(
          and(
            eq(resourceBlocks.resourceId, resource.id),
            lt(resourceBlocks.startsAt, overlapWindowEnd),
            gt(resourceBlocks.endsAt, startsAt),
          ),
        );
      if (nearbyBlocks.some((b) => resourceBlockConflicts(b, candidate, resource.bufferMinutes))) {
        throw new BookingConflictError("Dieser Zeitraum ist gesperrt");
      }

      // Find or create guest (per-restaurant) without a select/insert race.
      await tx
        .insert(guests)
        .values({
          restaurantId: restaurant.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone: data.phone ?? "",
        })
        .onConflictDoNothing({ target: [guests.restaurantId, guests.email] });
      const [guest] = await tx
        .select()
        .from(guests)
        .where(and(eq(guests.restaurantId, restaurant.id), eq(guests.email, email)))
        .limit(1);
      if (!guest) {
        throw new Error("guest upsert failed");
      }

      const [booking] = await tx
        .insert(resourceBookings)
        .values({
          restaurantId: restaurant.id,
          resourceId: resource.id,
          guestId: guest.id,
          linkedReservationId,
          startsAt,
          endsAt,
          partySize: data.partySize,
          status,
          priceCents,
          notes: data.notes ?? null,
          source: "online",
        })
        .returning();

      await tx.insert(resourceBookingManageTokens).values({
        bookingId: booking.id,
        token: hashToken(manageToken),
      });

      return { booking, guest };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return Response.json({ error: err.message }, { status: err.status, headers: CORS });
    }
    throw err;
  }

  const { booking, guest } = created;

  const base = appBaseUrl();
  const manageUrl = `${base}/${slug}/manage?resource_token=${encodeURIComponent(manageToken)}`;

  void sendResourceBookingConfirmedEmail({
    to: guest.email,
    guestName: `${guest.firstName} ${guest.lastName}`,
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    resourceName: resource.name,
    startsAt,
    endsAt,
    partySize: data.partySize,
    priceCents,
    manageUrl,
    pending: status === "pending",
  }).catch((err) => {
    console.error("resource booking mail failed", err);
  });

  return Response.json(
    {
      success: true,
      booking: {
        id: booking.id,
        status: booking.status,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        priceCents: booking.priceCents,
      },
    },
    { headers: CORS, status: 201 },
  );
}
