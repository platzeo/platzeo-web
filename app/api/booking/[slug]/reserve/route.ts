import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  guests,
  tables,
  reservations,
  bookingVerifications,
  reservationManageTokens,
  events,
} from "@/lib/db/schema";
import { eq, and, sql, gte, lte } from "drizzle-orm";
import {
  sendBookingConfirmedEmail,
  sendBookingPendingEmail,
  sendBookingVerificationEmail,
} from "@/lib/email";
import { bookingReserveApiSchema, zodFieldErrors } from "@/lib/validations";
import { dispatchWebhook } from "@/lib/webhooks";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
  rateLimit,
} from "@/lib/security";

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  // Throttle unauthenticated booking creation to curb DB/email floods.
  const ip = clientIp(request);
  const rlIp = rateLimit(`reserve:ip:${ip}`, 10, 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rlIp.retryAfter),
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }
  const rlSlug = rateLimit(`reserve:slug:${slug}`, 60, 60_000);
  if (!rlSlug.ok) {
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rlSlug.retryAfter),
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }

  const body = await request.json();

  const parsed = bookingReserveApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const { date, time, partySize, firstName, lastName, email } = parsed.data;

  // Fetch restaurant
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  // Validate party size
  if (partySize > restaurant.maxPartySize) {
    return Response.json(
      { error: `Maximum party size is ${restaurant.maxPartySize}` },
      { status: 400 }
    );
  }

  // Validate & normalise custom-field answers against the restaurant's config.
  // We only persist answers for fields that are actually configured, and we
  // enforce the "required" flag server-side (the client enforces it too).
  const configuredCustomFields = restaurant.customFields ?? [];
  const submittedCustomFields = parsed.data.customFields ?? [];
  const customFieldAnswers: { label: string; value: string }[] = [];
  for (const field of configuredCustomFields) {
    const answer = submittedCustomFields.find((a) => a.label === field.label);
    const value = (answer?.value ?? "").trim();
    if (field.required && !value) {
      return Response.json(
        { error: `Bitte füllen Sie das Feld „${field.label}“ aus` },
        { status: 400 }
      );
    }
    if (value) customFieldAnswers.push({ label: field.label, value });
  }

  // Marketing opt-in is only honoured when the restaurant actually shows the
  // newsletter checkbox, so a forged request can't subscribe a guest silently.
  const marketingConsent =
    !!restaurant.newsletterEnabled && parsed.data.newsletterOptIn === true;

  // Determine turnover duration
  const turnoverByPartySize = restaurant.turnoverByPartySize || {};
  const durationMinutes =
    turnoverByPartySize[String(partySize)] ||
    restaurant.defaultTurnoverMinutes;
  const bufferMinutes = restaurant.bufferMinutes;

  // Determine confirmation mode
  const isRequestMode =
    restaurant.requestModeAbovePartySize != null &&
    partySize > restaurant.requestModeAbovePartySize;

  const needsVerification = restaurant.requireEmailVerification;

  // If email verification is required, reservation stays pending until verified
  const status = needsVerification
    ? "pending"
    : isRequestMode || restaurant.confirmationMode === "request"
      ? "pending"
      : "confirmed";

  // Find an available table
  const availableTables = await db
    .select()
    .from(tables)
    .where(
      and(
        eq(tables.restaurantId, restaurant.id),
        eq(tables.isOnlineBookable, true),
        sql`${tables.maxCapacity} >= ${partySize}`,
        sql`${tables.status} != 'maintenance'`
      )
    )
    .orderBy(tables.maxCapacity); // prefer smallest fitting table

  const existingReservations = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurant.id),
        eq(reservations.date, date),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`
      )
    );

  const [timeH, timeM] = time.split(":").map(Number);
  const slotStart = timeH * 60 + timeM;
  const slotEnd = slotStart + durationMinutes + bufferMinutes;

  // Reject if a published event blocks the whole house at this time, or
  // collect blocked table ids to skip during table assignment.
  const dayStart = new Date(date + "T00:00:00");
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const blockingEventsForDay = await db
    .select({
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      blockWholeHouse: events.blockWholeHouse,
      blockedTableIds: events.blockedTableIds,
    })
    .from(events)
    .where(
      and(
        eq(events.restaurantId, restaurant.id),
        eq(events.published, true),
        eq(events.blockEnabled, true),
        lte(events.startsAt, dayEnd),
        gte(events.endsAt, dayStart),
      ),
    );

  const eventBlocksForSlot = blockingEventsForDay
    .map((e) => {
      const startMin = Math.max(
        0,
        Math.floor((e.startsAt.getTime() - dayStart.getTime()) / 60000),
      );
      const endMin = Math.min(
        24 * 60,
        Math.ceil((e.endsAt.getTime() - dayStart.getTime()) / 60000),
      );
      return {
        startMin,
        endMin,
        wholeHouse: e.blockWholeHouse,
        tableIds: new Set(e.blockedTableIds ?? []),
      };
    })
    .filter((b) => slotStart < b.endMin && slotEnd > b.startMin);

  if (eventBlocksForSlot.some((b) => b.wholeHouse)) {
    return Response.json(
      { error: "Zu dieser Zeit findet eine Veranstaltung statt" },
      { status: 409 },
    );
  }
  const blockedTableIds = new Set<string>();
  for (const b of eventBlocksForSlot) {
    for (const id of b.tableIds) blockedTableIds.add(id);
  }

  let assignedTableId: string | null = null;

  for (const table of availableTables) {
    if (blockedTableIds.has(table.id)) continue;
    const hasConflict = existingReservations.some((res) => {
      const isDirectMatch = res.tableId === table.id;
      const combined = (res.combinedTableIds as string[] | null) || [];
      const isInCombo = combined.includes(table.id);
      if (!isDirectMatch && !isInCombo) return false;
      const [resH, resM] = res.time.split(":").map(Number);
      const resStart = resH * 60 + resM;
      const resEnd = resStart + res.durationMinutes + bufferMinutes;
      return slotStart < resEnd && slotEnd > resStart;
    });

    if (!hasConflict) {
      assignedTableId = table.id;
      break;
    }
  }

  if (!assignedTableId) {
    return Response.json(
      { error: "No tables available for this time slot" },
      { status: 409 }
    );
  }

  // Find or create guest
  let [guest] = await db
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.restaurantId, restaurant.id),
        eq(guests.email, email)
      )
    )
    .limit(1);

  let isNewGuest = false;
  if (!guest) {
    isNewGuest = true;
    [guest] = await db
      .insert(guests)
      .values({
        restaurantId: restaurant.id,
        firstName,
        lastName,
        email,
        phone: body.phone || "",
        marketingConsent,
      })
      .returning();
  } else if (marketingConsent && !guest.marketingConsent) {
    // Upgrade an existing guest to subscribed when they opt in again.
    // We never silently un-subscribe here.
    [guest] = await db
      .update(guests)
      .set({ marketingConsent: true, updatedAt: new Date() })
      .where(eq(guests.id, guest.id))
      .returning();
  }

  if (isNewGuest) {
    dispatchWebhook({
      restaurantId: restaurant.id,
      event: "guest.created",
      data: { guest },
    });
  }

  // Create reservation
  const [reservation] = await db
    .insert(reservations)
    .values({
      restaurantId: restaurant.id,
      guestId: guest.id,
      tableId: assignedTableId,
      date,
      time,
      partySize,
      durationMinutes,
      status,
      occasion: body.occasion || null,
      notes: body.notes || null,
      customFields: customFieldAnswers.length > 0 ? customFieldAnswers : null,
      source: "online",
    })
    .returning();

  dispatchWebhook({
    restaurantId: restaurant.id,
    event: "reservation.created",
    data: { reservation, guest },
  });
  if (status === "confirmed") {
    dispatchWebhook({
      restaurantId: restaurant.id,
      event: "reservation.confirmed",
      data: { reservation, guest },
    });
  }

  // Generate manage token for the reservation. Persist only the SHA-256
  // hash so a DB leak does not yield live cancel credentials.
  const manageToken = generateSecureToken(32);
  await db.insert(reservationManageTokens).values({
    reservationId: reservation.id,
    token: hashToken(manageToken),
  });

  // Always derive guest-facing URLs from the trusted app base URL so a forged
  // Host header cannot rewrite where manage/verify links point.
  const base = appBaseUrl();
  const manageUrl = `${base}/${slug}/manage?token=${encodeURIComponent(manageToken)}`;

  // If email verification required, send verification email instead of confirmation
  if (needsVerification) {
    const verifyToken = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await db.insert(bookingVerifications).values({
      reservationId: reservation.id,
      token: hashToken(verifyToken),
      expiresAt,
    });

    const verifyUrl = `${base}/${slug}/verify?token=${encodeURIComponent(verifyToken)}`;

    sendBookingVerificationEmail({
      guestEmail: guest.email,
      guestName: `${guest.firstName} ${guest.lastName}`,
      restaurantName: restaurant.name,
      verifyUrl,
      date,
      time,
      partySize,
    });

    return Response.json(
      {
        ...reservation,
        verificationRequired: true,
        guest: { firstName: guest.firstName, lastName: guest.lastName, email: guest.email },
      },
      { status: 201 }
    );
  }

  // Send confirmation or pending email (source is always "online" here, not walkin)
  const emailParams = {
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    restaurantName: restaurant.name,
    restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
    restaurantPhone: restaurant.phone || "",
    date,
    time,
    partySize,
    manageUrl,
  };

  if (status === "confirmed") {
    sendBookingConfirmedEmail(emailParams);
  } else {
    sendBookingPendingEmail(emailParams);
  }

  return Response.json(
    {
      ...reservation,
      guest: { firstName: guest.firstName, lastName: guest.lastName, email: guest.email },
    },
    { status: 201 }
  );
}
