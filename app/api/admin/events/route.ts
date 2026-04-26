import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import { eventCreateSchema, zodFieldErrors } from "@/lib/validations";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const rows = await db
    .select({
      event: events,
      signupCount: sql<number>`COUNT(${eventSignups.id})::int`,
    })
    .from(events)
    .leftJoin(
      eventSignups,
      and(
        eq(eventSignups.eventId, events.id),
        sql`${eventSignups.status} != 'cancelled'`,
      ),
    )
    .where(eq(events.restaurantId, restaurantId))
    .groupBy(events.id)
    .orderBy(events.startsAt);

  return Response.json(
    rows.map((r) => ({ ...r.event, signupCount: r.signupCount })),
  );
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();
  const parsed = eventCreateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;

  const [created] = await db
    .insert(events)
    .values({
      restaurantId,
      title: data.title,
      slug: data.slug,
      description: data.description ?? "",
      imageUrl: data.imageUrl ?? null,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      published: data.published ?? false,
      signupEnabled: data.signupEnabled ?? false,
      signupCapacity: data.signupCapacity ?? null,
      signupClosesAt: data.signupClosesAt ? new Date(data.signupClosesAt) : null,
      signupPriceCents: data.signupPriceCents ?? null,
      blockEnabled: data.blockEnabled ?? false,
      blockWholeHouse: data.blockWholeHouse ?? false,
      blockedTableIds: data.blockedTableIds ?? [],
    })
    .returning();

  return Response.json(created, { status: 201 });
}
