/**
 * POST /api/booking/<slug>/group-request: a party above the online maximum
 * asks with a message. It becomes a pending reservation without a table, and
 * the restaurant answers it like every other request.
 */
import { type NextRequest } from "next/server";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookingVerifications, guests, reservations, restaurants } from "@/lib/db/schema";
import { hasNulByte } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import {
  BookingConflictError,
  adjacentDates,
  bookingLock,
  closedDayParams,
  resolveBookableSlot,
} from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { sendQuotaMailsInBackground } from "@/lib/billing/notify";
import { consumeReservationQuota } from "@/lib/billing/quota";
import {
  bookingErrorResponse,
  bookingFieldErrors,
  requestedBookingLang,
  resolveBookingLang,
  phoneMissing,
} from "@/lib/booking-errors";
import { loadOpening } from "@/lib/closures";
import { recordReservationCreated } from "@/lib/events";
import { holdUntilLinkIsSent, queueReservationMail } from "@/lib/events/mail/guest-queue";
import { hoursOfDay } from "@/lib/opening-hours";
import { largestGroup } from "@/lib/public-restaurant";
import { clientIp, generateSecureToken, hashToken } from "@/lib/security";
import { groupRequestSchema } from "@/lib/validations";
import { dispatchWebhook } from "@/lib/webhooks";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  const limit = await rateLimitDb(`group:ip:${clientIp(request)}`, 5, 60_000);
  if (!limit.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, { "Retry-After": String(limit.retryAfter) });
  }
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  const houseLang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, houseLang);
  }
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, houseLang);
  const parsed = groupRequestSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, houseLang, undefined, undefined, bookingFieldErrors(parsed.error, houseLang));
  }
  const input = parsed.data;
  const formLang = input.lang ?? requested ?? null;
  const lang = formLang ?? houseLang;
  const { date, time, partySize, firstName, lastName } = input;
  const phone = input.phone ?? "";
  const noPhone = phoneMissing(restaurant, phone, lang);
  if (noPhone) return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, undefined, noPhone);
  const email = input.email.trim().toLowerCase();

  // A party that can book online books, one the house has no seats for calls.
  const largest = await largestGroup(restaurant);
  if (largest === null || partySize > largest) {
    return bookingErrorResponse("PARTY_SIZE_TOO_LARGE", 400, lang, { max: largest ?? restaurant.maxPartySize });
  }
  if (partySize <= restaurant.maxPartySize) {
    return bookingErrorResponse("PARTY_SIZE_TOO_SMALL", 400, lang, { min: restaurant.maxPartySize + 1 });
  }

  const now = new Date();
  const gate = await loadBookingGate(restaurant, now);
  const day = hoursOfDay(await loadOpening(restaurant, date), date);
  // Day and time as for every booking; whether there is room the restaurant
  // decides, also past its limit per start time (the drawer says so).
  const slot = resolveBookableSlot(
    { ...restaurant, maxPartySize: partySize },
    day.shifts,
    date,
    time,
    partySize,
    now,
    undefined,
    gate.table,
  );
  if (!slot.ok) {
    return bookingErrorResponse(slot.code, slot.status, lang, slot.reason === "closed" ? closedDayParams(day) : slot.params);
  }

  const needsVerification = restaurant.requireEmailVerification;
  const answer = needsVerification ? { status: "pending", verificationRequired: true } : { status: "pending" };
  let result;
  try {
    result = await db.transaction(async (tx) => {
      // The locks of every booking: the group takes its seats at this start time too.
      for (const near of adjacentDates(date)) await tx.execute(bookingLock(restaurant.id, near));
      // Sent twice is asked once.
      const [repeat] = await tx
        .select({ id: reservations.id })
        .from(reservations)
        .innerJoin(guests, eq(guests.id, reservations.guestId))
        .where(
          and(
            eq(reservations.restaurantId, restaurant.id),
            eq(guests.email, email),
            eq(reservations.date, date),
            gt(reservations.partySize, restaurant.maxPartySize),
            inArray(reservations.status, ["pending", "confirmed"]),
          ),
        )
        .limit(1);
      if (repeat) return null;

      const [{ inserted, ...guest }] = await tx
        .insert(guests)
        .values({ restaurantId: restaurant.id, firstName, lastName, email, phone })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: { firstName, lastName, ...(phone ? { phone } : {}), updatedAt: now },
        })
        .returning({
          id: guests.id,
          firstName: guests.firstName,
          lastName: guests.lastName,
          email: guests.email,
          phone: guests.phone,
          marketingConsent: guests.marketingConsent,
          createdAt: guests.createdAt,
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const [reservation] = await tx
        .insert(reservations)
        .values({
          restaurantId: restaurant.id,
          guestId: guest.id,
          date,
          time,
          partySize,
          durationMinutes: slot.durationMinutes,
          status: "pending",
          notes: input.message || null,
          source: "online",
          lang: formLang,
          reviewNotice: input.reviewNotice,
          phone: phone || null,
        })
        .returning();
      if (needsVerification) {
        await tx.insert(bookingVerifications).values({
          reservationId: reservation.id,
          token: hashToken(generateSecureToken(32)),
          expiresAt: holdUntilLinkIsSent(reservation),
        });
      }
      await recordReservationCreated({ guest }, { reservation, guest, awaitingVerification: needsVerification }, tx);
      await queueReservationMail(tx, needsVerification ? "reservation.verify" : "reservation.received", reservation);
      const usage = await consumeReservationQuota(tx, { restaurantId: restaurant.id, reservationId: reservation.id, now, lang });
      return { reservation, guest, isNewGuest: inserted, usage };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) return bookingErrorResponse(err.code, err.status, lang, err.params);
    throw err;
  }
  if (result) {
    const { reservation, guest, usage } = result;
    sendQuotaMailsInBackground(usage.orgId, usage.period, usage.notifications);
    if (result.isNewGuest) dispatchWebhook({ restaurantId: restaurant.id, event: "guest.created", data: { guest } });
    dispatchWebhook({ restaurantId: restaurant.id, event: "reservation.created", data: { reservation, guest } });
  }
  return Response.json(answer, { status: 201 });
}
