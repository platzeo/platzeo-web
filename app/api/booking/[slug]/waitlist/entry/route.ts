/**
 * POST /api/booking/<slug>/waitlist/entry { token, action }: the guest takes
 * the offered table ("accept"), lets it go because the time does not suit and
 * stays on the list ("decline"), or leaves the list ("leave").
 */
import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, waitlistEntries } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { guestLangOf } from "@/lib/guest-language";
import { clientIp } from "@/lib/security";
import { acceptOffer, endOffer, removeEntry } from "@/lib/waitlist";
import { waitlistEntryIdFromToken } from "@/lib/waitlist/link";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  const limit = await rateLimitDb(`waitlist:entry:${clientIp(request)}`, 10, 60_000);
  if (!limit.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, { "Retry-After": String(limit.retryAfter) });
  }
  let body: { token?: unknown; action?: unknown } | null;
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, requested ?? "de");
  }
  const entryId = typeof body?.token === "string" ? waitlistEntryIdFromToken(body.token) : null;
  if (!entryId) return bookingErrorResponse("TOKEN_INVALID", 404, requested ?? "de");

  const [found] = await db
    .select({ entry: waitlistEntries, restaurant: restaurants })
    .from(waitlistEntries)
    .innerJoin(restaurants, eq(restaurants.id, waitlistEntries.restaurantId))
    .where(and(eq(waitlistEntries.id, entryId), eq(restaurants.slug, slug)))
    .limit(1);
  if (!found) return bookingErrorResponse("WAITLIST_OVER", 410, requested ?? "de");
  const { entry, restaurant } = found;
  const lang = requested ?? guestLangOf(entry, restaurant.bookingLanguage);

  if (body?.action === "leave") {
    const removed = await removeEntry(restaurant.id, entry.id, { guest: null });
    return removed ? Response.json({ status: "removed" }) : bookingErrorResponse("WAITLIST_OVER", 410, lang);
  }
  if (body?.action === "decline") {
    await endOffer(restaurant.id, entry.id, { guest: null });
    return Response.json({ status: "waiting" });
  }
  if (body?.action !== "accept") return bookingErrorResponse("INVALID_ACTION", 400, lang);
  const result = await acceptOffer(restaurant.id, entry.id);
  if (!result.ok) {
    return bookingErrorResponse(result.reason === "expired" ? "OFFER_EXPIRED" : "WAITLIST_OVER", 410, lang);
  }
  // Asked for a card or a deposit first: the page goes on with that.
  return Response.json({ status: result.payment ? "paying" : "confirmed" });
}
