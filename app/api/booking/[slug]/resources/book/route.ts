import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  resources,
  resourceBookings,
  resourceBookingManageTokens,
  resourceBlocks,
} from "@/lib/db/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";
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

  // Reject if a block conflicts, or all units are already booked at this time.
  const overlapEnd = new Date(endsAt.getTime() + resource.bufferMinutes * 60000);

  const overlappingBookings = await db
    .select({ id: resourceBookings.id })
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.resourceId, resource.id),
        sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
        lte(resourceBookings.startsAt, overlapEnd),
        gte(resourceBookings.endsAt, startsAt),
      ),
    );
  const quantity = Math.max(1, resource.quantity);
  if (overlappingBookings.length >= quantity) {
    return Response.json(
      { error: "Dieser Zeitraum ist bereits belegt" },
      { status: 409, headers: CORS },
    );
  }

  const conflictingBlocks = await db
    .select({ id: resourceBlocks.id })
    .from(resourceBlocks)
    .where(
      and(
        eq(resourceBlocks.resourceId, resource.id),
        lte(resourceBlocks.startsAt, endsAt),
        gte(resourceBlocks.endsAt, startsAt),
      ),
    )
    .limit(1);
  if (conflictingBlocks.length > 0) {
    return Response.json(
      { error: "Dieser Zeitraum ist gesperrt" },
      { status: 409, headers: CORS },
    );
  }

  // Find or create guest (per-restaurant)
  const email = data.email.toLowerCase();
  let [guest] = await db
    .select()
    .from(guests)
    .where(
      and(eq(guests.restaurantId, restaurant.id), eq(guests.email, email)),
    )
    .limit(1);
  if (!guest) {
    [guest] = await db
      .insert(guests)
      .values({
        restaurantId: restaurant.id,
        firstName: data.firstName,
        lastName: data.lastName,
        email,
        phone: data.phone ?? "",
      })
      .returning();
  }

  const priceCents = computeResourcePriceCents({
    priceMode: resource.priceMode,
    priceCents: resource.priceCents,
    durationMinutes,
    partySize: data.partySize,
  });

  const status =
    resource.confirmationMode === "request" ? "pending" : "confirmed";

  const [booking] = await db
    .insert(resourceBookings)
    .values({
      restaurantId: restaurant.id,
      resourceId: resource.id,
      guestId: guest.id,
      linkedReservationId: data.linkedReservationId ?? null,
      startsAt,
      endsAt,
      partySize: data.partySize,
      status,
      priceCents,
      notes: data.notes ?? null,
      source: "online",
    })
    .returning();

  const manageToken = generateSecureToken(32);
  await db.insert(resourceBookingManageTokens).values({
    bookingId: booking.id,
    token: hashToken(manageToken),
  });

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
