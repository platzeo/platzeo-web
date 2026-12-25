import { type NextRequest } from "next/server";
import QRCode from "qrcode";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { clientIp } from "@/lib/security";
import { signupOfCode, ticketAddress } from "@/lib/tickets/code";

/**
 * GET /api/booking/[slug]/ticket?code=…: the square code for the door as a
 * picture, for the mail. Only draws a code that is one of ours, and says
 * nothing about it.
 */
export async function GET(request: NextRequest) {
  const lang = requestedBookingLang(request) ?? "de";
  const rl = await rateLimitDb(`ticket:${clientIp(request)}`, 60, 60_000);
  if (!rl.ok) return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(rl.retryAfter) });
  const code = request.nextUrl.searchParams.get("code");
  if (!code || !signupOfCode(code)) return bookingErrorResponse("TOKEN_INVALID", 404, lang);
  const png = await QRCode.toBuffer(ticketAddress(code), { width: 440, margin: 2, errorCorrectionLevel: "M" });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400", "X-Robots-Tag": "noindex" },
  });
}
