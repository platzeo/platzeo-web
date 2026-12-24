import { type NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { endReviewMails, guestOfReviewLink } from "@/lib/reviews";
import { clientIp } from "@/lib/security";

/**
 * POST /api/booking/<slug>/reviews/end?token=…: no more mails that ask for a
 * review. Called by the page behind the link in the mail, and by mail
 * programs that show "Abmelden" themselves (RFC 8058), which is why the
 * token is in the address and the body is not read. A GET changes nothing:
 * mail scanners open links.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lang = requestedBookingLang(request) ?? "de";
  const limit = await rateLimitDb(`reviews:end:${clientIp(request)}`, 30, 60_000);
  if (!limit.ok) return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(limit.retryAfter) });
  const guest = await guestOfReviewLink(slug, request.nextUrl.searchParams.get("token") ?? "");
  if (!guest) return bookingErrorResponse("TOKEN_INVALID", 404, lang);
  await endReviewMails(guest);
  return Response.json({ status: "ended" });
}
