import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, tables } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { eventCreateSchema, zodFieldErrors } from "@/lib/validations";
import { recordEvent, initial } from "@/lib/events";

export async function GET() {
  const ctx = await authorize("events.read");
  if (ctx instanceof Response) return ctx;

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
    .where(eq(events.restaurantId, ctx.restaurantId))
    .groupBy(events.id)
    .orderBy(events.startsAt);

  return Response.json(
    rows.map((r) => ({ ...r.event, signupCount: r.signupCount })),
  );
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const body = await request.json();
  const parsed = eventCreateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;

  // Tables an event blocks are stored as references: they must be the
  // caller's own.
  if (!(await belongsToRestaurant(tables, data.blockedTableIds, ctx.restaurantId))) {
    return Response.json(
      {
        error: "Tisch nicht gefunden",
        errors: { blockedTableIds: "Tisch nicht gefunden" },
      },
      { status: 400 },
    );
  }

  const [created] = await db
    .insert(events)
    .values({
      restaurantId: ctx.restaurantId,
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

  await recordEvent(ctx, {
    action: "event.created",
    entity: { type: "event", id: created.id, label: created.title },
    changes: initial(created, [
      "startsAt",
      "endsAt",
      "published",
      "signupEnabled",
      "signupCapacity",
      "signupPriceCents",
      "blockEnabled",
      "blockWholeHouse",
    ]),
  });

  return Response.json(created, { status: 201 });
}
