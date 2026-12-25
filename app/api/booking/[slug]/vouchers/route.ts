import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hasNulByte } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { restaurantIsLive } from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { bookingErrorResponse, bookingFieldErrors, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { addDaysStr, isDateStr, todayStr } from "@/lib/dates";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { accountForPayment } from "@/lib/payments/account";
import { guestPayment } from "@/lib/payments/booking";
import { paymentsConfigured } from "@/lib/payments/config";
import { clientIp } from "@/lib/security";
import { MAX_MESSAGE, MAX_NAME, mayBuy } from "@/lib/vouchers/rules";
import { sellOnline } from "@/lib/vouchers/sell";
import { loadVoucherSettings } from "@/lib/vouchers/settings";

const email = z.string().trim().toLowerCase().max(254).email();

const schema = z.object({
  value: z.number().int(),
  email,
  recipientName: z.string().trim().max(MAX_NAME).default(""),
  message: z.string().trim().max(MAX_MESSAGE).default(""),
  /** To somebody else, on a day within a year. Left out: only the buyer gets it. */
  deliver: z.object({ to: email, on: z.string().refine(isDateStr) }).nullable().default(null),
  lang: z.enum(["de", "en"]).optional(),
  browserKey: z.string().max(100).optional(),
});

/** POST /api/booking/[slug]/vouchers: a voucher to be paid now. Answers with the payment, as the other bookings do. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const requested = requestedBookingLang(request);
  const rl = await rateLimitDb(`voucher-buy:${clientIp(request)}`, 10, 60_000);
  if (!rl.ok) return bookingErrorResponse("RATE_LIMITED", 429, requested ?? "de", undefined, { "Retry-After": String(rl.retryAfter) });
  const { slug } = await params;
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  let lang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, lang);
  }
  if (hasNulByte(body)) return bookingErrorResponse("INVALID_JSON", 400, lang);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return bookingErrorResponse("VALIDATION_FAILED", 400, lang, undefined, undefined, bookingFieldErrors(parsed.error, lang));
  const data = parsed.data;
  lang = data.lang ?? lang;
  const today = todayStr();
  if (data.deliver && (data.deliver.on < today || data.deliver.on > addDaysStr(today, 366))) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, lang);
  }

  const [settings, gate] = await Promise.all([loadVoucherSettings(restaurant.id), loadBookingGate(restaurant)]);
  const sells = paymentsConfigured() && settings.enabled && !!restaurant.orgId && restaurantIsLive(restaurant) && gate.extras.open;
  const { account, usable } = sells ? await accountForPayment(restaurant.orgId) : { account: null, usable: false };
  if (!account || !usable) return bookingErrorResponse("TICKETS_UNAVAILABLE", 409, lang);
  if (!mayBuy(settings, data.value)) return bookingErrorResponse("VALIDATION_FAILED", 400, lang);

  // Before anybody pays.
  const { sheetProblem } = await import("@/lib/vouchers/pdf");
  const problem = sheetProblem(data);
  if (problem) return "letters" in problem ? bookingErrorResponse("VOUCHER_LETTERS", 400, lang, { letters: problem.letters }) : bookingErrorResponse("VOUCHER_WORDS_LONG", 400, lang);

  const sold = await db.transaction((tx) =>
    sellOnline(tx, {
      restaurant: { id: restaurant.id, orgId: restaurant.orgId! },
      cents: data.value,
      buyerEmail: data.email,
      recipientName: data.recipientName,
      message: data.message,
      deliver: data.deliver,
      lang,
      account,
      browserKey: data.browserKey,
      now: new Date(),
    }),
  );
  const payment = sold && (await guestPayment(sold.link, slug));
  if (!payment) return bookingErrorResponse("TICKETS_UNAVAILABLE", 409, lang);
  return Response.json({ payment }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
