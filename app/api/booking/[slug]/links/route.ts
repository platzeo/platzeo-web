import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { answerFloor } from "@/lib/answer-floor";
import { accountAttemptLimit, rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, bookingFieldErrors, requestedBookingLang, resolveBookingLang } from "@/lib/booking-errors";
import { bookingsAhead } from "@/lib/events/mail/guest-links";
import { queueGuestMail } from "@/lib/events/mail/guest-queue";
import { clientIp } from "@/lib/security";

const HOUR = 60 * 60_000;
const schema = z.object({
  email: z.string().trim().min(1).max(254).email(),
  lang: z.enum(["de", "en"]).optional().catch(undefined),
});

/**
 * POST /api/booking/<slug>/links { email }: a guest who lost the mail gets the
 * links to everything that lies ahead under this address at this restaurant.
 *
 * The answer is the same and takes the same time whether or not there is
 * anything, so nobody learns who has a table here.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const requested = requestedBookingLang(request);
  const tooMany = (retryAfter: number, lang: "de" | "en") =>
    bookingErrorResponse("RATE_LIMITED", 429, lang, undefined, { "Retry-After": String(retryAfter) });

  const ip = clientIp(request);
  const perIp = await rateLimitDb(`booking-links:ip:${ip}`, 10, HOUR);
  if (!perIp.ok) return tooMany(perIp.retryAfter, requested ?? "de");

  const [restaurant] = await db
    .select({ id: restaurants.id, bookingLanguage: restaurants.bookingLanguage })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requested ?? "de");
  const houseLang = requested ?? resolveBookingLang(restaurant.bookingLanguage);

  const body: unknown = await request.json().catch(() => null);
  if (body === null) return bookingErrorResponse("INVALID_JSON", 400, houseLang);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, houseLang, undefined, undefined, bookingFieldErrors(parsed.error, houseLang));
  }
  const lang = parsed.data.lang ?? houseLang;
  const email = parsed.data.email.toLowerCase();

  const hold = answerFloor();
  const limit = await accountAttemptLimit("booking-links", `${restaurant.id}:${email}`, ip, {
    perAddress: [3, HOUR],
    ceiling: [9, HOUR],
    share: 3,
  });
  if (!limit.ok) {
    await hold();
    return tooMany(limit.retryAfter, lang);
  }
  try {
    if ((await bookingsAhead(restaurant.id, email)).length > 0) {
      await queueGuestMail(db, {
        kind: "links.requested",
        restaurantId: restaurant.id,
        entityId: null,
        moment: crypto.randomUUID(),
        payload: { email, lang },
      });
    }
  } catch (err) {
    console.error("[booking links] failed:", err);
  }
  await hold();
  return Response.json({ ok: true });
}
