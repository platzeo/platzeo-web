import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { isRequestMode } from "@/lib/availability";
import { bookingErrorResponse, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { isDateStr } from "@/lib/dates";
import { guaranteeOf } from "@/lib/payments/booking";
import { paymentsConfig } from "@/lib/payments/config";
import { termsId } from "@/lib/payments/guarantee";
import { clientIp } from "@/lib/security";

/**
 * GET /api/booking/[slug]/guarantee?date=…&time=…&partySize=…&lang=…
 *
 * What the restaurant asks for this booking: a card on file or a deposit,
 * with the sentence and the button the guest reads. `guarantee: null`:
 * nothing. The reserve route wants `id` back.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const query = request.nextUrl.searchParams;
  const requested = requestedBookingLang(request);
  const config = paymentsConfig();
  if (!config) return bookingErrorResponse("PAYMENTS_NOT_CONFIGURED", 503, requested ?? "de");
  const rl = await rateLimitDb(`guarantee:${clientIp(request)}`, 60, 60_000);
  if (!rl.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, { "Retry-After": String(rl.retryAfter) });
  }

  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  const lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);
  const date = query.get("date") ?? "";
  const time = query.get("time") ?? "";
  const partySize = Number(query.get("partySize"));
  if (!isDateStr(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isInteger(partySize) || partySize < 1 || partySize > 200) {
    return bookingErrorResponse("INVALID_PARAMETERS", 400, lang);
  }

  const asRequest = isRequestMode(restaurant, partySize) || restaurant.confirmationMode === "request";
  const found = await guaranteeOf(restaurant, { date, time, partySize, request: asRequest, lang });
  if (!found?.usable) return Response.json({ guarantee: null });
  const { kind, amount, text, button } = found.terms;
  return Response.json({
    guarantee: {
      id: termsId(found.terms),
      kind,
      amount,
      text,
      button,
      stripe: { publishableKey: config.publishableKey, account: found.account.stripeAccountId },
    },
  });
}
