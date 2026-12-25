import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hasNulByte } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, bookingFieldErrors, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { clientIp } from "@/lib/security";
import { mayWithdraw } from "@/lib/vouchers/settings";
import { declareWithdrawal } from "@/lib/vouchers/withdrawal";

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  contract: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().max(254).email(),
  lang: z.enum(["de", "en"]).optional(),
});

/**
 * POST /api/booking/[slug]/voucher-withdrawal { name, contract, email }: "Widerruf bestätigen"
 * (§ 356a BGB). Answers with the moment it came in, whatever was written: whether there is such a
 * voucher is not said.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  let lang = requestedBookingLang(request) ?? "de";
  // Only a machine gets here: a withdrawal counts when it arrives, so no person may be turned away.
  const rl = await rateLimitDb(`voucher-withdrawal:${clientIp(request)}`, 100, 3_600_000);
  if (!rl.ok) return bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(rl.retryAfter) });
  const [restaurant] = await db
    .select({ id: restaurants.id, bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, (await params).slug))
    .limit(1);
  if (!restaurant || !(await mayWithdraw(restaurant.id))) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, lang);
  lang = requestedBookingLang(request) ?? resolveBookingLang(restaurant.bookingLanguage);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang);
  }
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, lang);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, undefined, bookingFieldErrors(parsed.error, lang));
  const { name, contract, email } = parsed.data;
  // The form sends a mail to any address somebody types. Above the limits only that mail stays away.
  const [bySender, byAddress] = [
    await rateLimitDb(`voucher-withdrawal-mail:${clientIp(request)}`, 10, 3_600_000),
    await rateLimitDb(`voucher-withdrawal-to:${email}`, 5, 3_600_000),
  ];
  const mailed = bySender.ok && byAddress.ok;
  const { receivedAt } = await declareWithdrawal({ restaurantId: restaurant.id, name, contract, email, lang: parsed.data.lang ?? lang, holdMail: !mailed });
  return Response.json({ receivedAt, mailed }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
