import { type NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { readPaymentToken } from "@/lib/payments/token";
import { clientIp } from "@/lib/security";
import { voucherOfLink } from "@/lib/vouchers/bought";
import { renderSheet, sheetName } from "@/lib/vouchers/mail";

/** GET /api/booking/[slug]/voucher?token=<of the payment>: the sheet to print, for the browser that has just paid. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const lang = requestedBookingLang(request) ?? "de";
  const rl = await rateLimitDb(`voucher-pdf:${clientIp(request)}`, 20, 60_000);
  if (!rl.ok) return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(rl.retryAfter) });
  const voucher = await voucherOfLink(readPaymentToken(request.nextUrl.searchParams.get("token")), (await params).slug);
  if (!voucher) return bookingErrorResponse("TOKEN_INVALID", 404, lang);
  return new Response(new Uint8Array(await renderSheet(voucher)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${sheetName(voucher)}"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
