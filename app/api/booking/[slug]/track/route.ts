import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurants, bookingEvents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { clientIp, rateLimit } from "@/lib/security";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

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
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  partySize: z.number().int().min(1).max(50).optional(),
  step: z.string().max(32).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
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
  const rlIp = rateLimit(`track:ip:${ip}`, 120, 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...CORS, "Retry-After": String(rlIp.retryAfter) } },
    );
  }
  const rlSlug = rateLimit(`track:slug:${slug}`, 600, 60_000);
  if (!rlSlug.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...CORS, "Retry-After": String(rlSlug.retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400, headers: CORS });
  }

  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", issues: parsed.error.issues },
      { status: 400, headers: CORS },
    );
  }

  const [restaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return Response.json({ error: "Restaurant not found" }, { status: 404, headers: CORS });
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
