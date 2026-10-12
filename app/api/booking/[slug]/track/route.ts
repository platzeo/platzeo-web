import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurants, bookingEvents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { isDateStr } from "@/lib/dates";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

// `meta` is a handful of facts about one step of the form ("status",
// "error", "newsletterOptIn"). It is stored as sent, so it is bounded: a few
// short keys, plain values, no nesting. Anything else is refused.
const META_MAX_KEYS = 12;
const META_MAX_BYTES = 2000;
const metaText = z.string().max(2000).transform((s) => s.slice(0, 300));
const metaValue = z.union([metaText, z.number().finite(), z.boolean(), z.null()]);
const metaSchema = z
  .record(z.string().min(1).max(40), metaValue)
  .refine((m) => Object.keys(m).length <= META_MAX_KEYS, "too many keys")
  .refine((m) => Buffer.byteLength(JSON.stringify(m)) <= META_MAX_BYTES, "too large");

/** Bodies are small; anything longer is not read into memory as JSON. */
const BODY_MAX_BYTES = 8000;

const eventSchema = z.object({
  sessionId: z
    .string()
    .min(8)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/),
  event: z.enum([
    "view",
    "party_size_selected",
    "date_selected",
    "time_selected",
    "step_changed",
    "submit_started",
    "submit_succeeded",
    "submit_failed",
  ]),
  date: z.string().refine(isDateStr).optional(),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  partySize: z.number().int().min(1).max(50).optional(),
  step: z.string().max(32).optional(),
  meta: metaSchema.optional(),
  referrer: z.string().max(2000).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  // Cap each session and each restaurant; events are cheap but a runaway
  // page could spam. Window aligns with `/reserve`.
  const ip = clientIp(request);
  const rlIp = await rateLimitDb(`track:ip:${ip}`, 120, 60_000);
  if (!rlIp.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requestedBookingLang(request) ?? "de", undefined, {
      ...CORS,
      "Retry-After": String(rlIp.retryAfter),
    });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > BODY_MAX_BYTES) {
      return bookingErrorResponse("VALIDATION_FAILED", 413, requestedBookingLang(request) ?? "de", undefined, CORS);
    }
    body = JSON.parse(text);
  } catch {
    return bookingErrorResponse("INVALID_JSON", 400, requestedBookingLang(request) ?? "de", undefined, CORS);
  }

  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) {
    return bookingErrorResponse("VALIDATION_FAILED", 400, requestedBookingLang(request) ?? "de", undefined, CORS, {
      fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "")))].filter(Boolean),
    });
  }

  // Counted after validation: junk cannot use up a restaurant's allowance
  // and switch its statistics off.
  const rlSlug = await rateLimitDb(`track:slug:${slug}`, 600, 60_000);
  if (!rlSlug.ok) {
    return bookingErrorResponse("RATE_LIMITED", 429, requestedBookingLang(request) ?? "de", undefined, {
      ...CORS,
      "Retry-After": String(rlSlug.retryAfter),
    });
  }

  const [restaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requestedBookingLang(request) ?? "de", undefined, CORS);
  }

  const ua = request.headers.get("user-agent") ?? null;

  await db.insert(bookingEvents).values({
    restaurantId: restaurant.id,
    sessionId: parsed.data.sessionId,
    event: parsed.data.event,
    bookingDate: parsed.data.date ?? null,
    bookingTime: parsed.data.time ?? null,
    partySize: parsed.data.partySize ?? null,
    step: parsed.data.step ?? null,
    meta: parsed.data.meta ?? null,
    referrer: parsed.data.referrer ?? null,
    userAgent: ua ? ua.slice(0, 255) : null,
  });

  return Response.json({ ok: true }, { status: 202, headers: CORS });
}
