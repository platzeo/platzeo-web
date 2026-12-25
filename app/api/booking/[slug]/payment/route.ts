import { type NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { guestPayment, leavePayment } from "@/lib/payments/booking";
import { paymentsConfigured } from "@/lib/payments/config";
import { readPaymentToken, type PaymentLink } from "@/lib/payments/token";
import { clientIp } from "@/lib/security";

type Context = { params: Promise<{ slug: string }> };
const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/** What the token was made for, or the answer that says why not. */
async function find(request: NextRequest, token: unknown): Promise<PaymentLink | Response> {
  const lang = requestedBookingLang(request) ?? "de";
  if (!paymentsConfigured()) return bookingErrorResponse("PAYMENTS_NOT_CONFIGURED", 503, lang);
  const rl = await rateLimitDb(`payment:${clientIp(request)}`, 60, 60_000);
  if (!rl.ok) return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(rl.retryAfter) });
  if (!token) return bookingErrorResponse("TOKEN_REQUIRED", 400, lang);
  return readPaymentToken(token) ?? bookingErrorResponse("TOKEN_INVALID", 404, lang);
}

/**
 * GET /api/booking/[slug]/payment?token=…
 *
 * How the payment of a booking stands at Stripe right now, and what the
 * browser needs to go on with it. The form asks after paying, the payment
 * page when it is opened: what counts is Stripe's answer. `stored=1` is for
 * the form in an embed that waits for the payment page: it gets what is
 * known here, without asking Stripe every few seconds.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const link = await find(request, request.nextUrl.searchParams.get("token"));
  if (link instanceof Response) return link;
  const payment = await guestPayment(link, slug, { stored: request.nextUrl.searchParams.get("stored") === "1" });
  return payment
    ? Response.json(payment, NO_STORE)
    : bookingErrorResponse("TOKEN_EXPIRED", 410, requestedBookingLang(request) ?? "de");
}

/** DELETE /api/booking/[slug]/payment?token=…: the guest goes back, the table is free again. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const { slug } = await params;
  const link = await find(request, request.nextUrl.searchParams.get("token"));
  if (link instanceof Response) return link;
  if (!link.collection) await leavePayment(link.paymentId, slug);
  return new Response(null, { status: 204 });
}
