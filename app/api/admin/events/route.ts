import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, eventSignups, tables } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { eventCreateSchema } from "@/lib/validations";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { isUniqueViolation, readJson, validationError } from "@/lib/api-errors";
import { parseEventInstant } from "@/lib/event-rules";
import { recordEvent, initial } from "@/lib/events";
import { refuseOnline } from "@/lib/tickets/settings";
import { slugTaken } from "./_lib/shared";

export async function GET() {
  const ctx = await authorize("events.read");
  if (ctx instanceof Response) return ctx;

  // `signupCount` is the number of sign-ups, `signupPersons` the seats they
  // take: the capacity of an event counts persons.
  const rows = await db
    .select({
      event: events,
      signupCount: sql<number>`COUNT(${eventSignups.id})::int`,
      signupPersons: sql<number>`COALESCE(SUM(${eventSignups.partySize}), 0)::int`,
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
    rows.map((r) => ({
      ...r.event,
      signupCount: r.signupCount,
      signupPersons: r.signupPersons,
    })),
  );
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = eventCreateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const data = parsed.data;
  // An upload of this restaurant or a picture the app ships, nobody else's.
  if (!mayStorePicture(data.imageUrl, ctx.restaurantId)) {
    return validationError({ imageUrl: FOREIGN_IMAGE_MESSAGE });
  }
  // The schema has checked both: these are dates.
  const startsAt = parseEventInstant(data.startsAt)!;
  const endsAt = parseEventInstant(data.endsAt)!;

  // Tables an event blocks are stored as references: they must be the
  // caller's own.
  if (!(await belongsToRestaurant(tables, data.blockedTableIds, ctx.restaurantId))) {
    return validationError({ blockedTableIds: "Tisch nicht gefunden" });
  }

  const refused = await refuseOnline(ctx.restaurantId, {
    paymentMode: data.signupEnabled ? data.paymentMode : "on_site",
    cents: data.signupPriceCents ?? 0,
    priceField: "signupPriceCents",
  });
  if (refused) return refused;

  let created: typeof events.$inferSelect;
  try {
    [created] = await db
      .insert(events)
      .values({
        restaurantId: ctx.restaurantId,
        title: data.title,
        slug: data.slug,
        description: data.description ?? "",
        imageUrl: data.imageUrl?.trim() || null,
        startsAt,
        endsAt,
        published: data.published ?? false,
        signupEnabled: data.signupEnabled ?? false,
        signupCapacity: data.signupCapacity ?? null,
        signupClosesAt: data.signupClosesAt ? parseEventInstant(data.signupClosesAt) : null,
        signupPriceCents: data.signupPriceCents ?? null,
        paymentMode: data.signupEnabled ? (data.paymentMode ?? "on_site") : "on_site",
        ...(data.refundHours !== undefined ? { refundHours: data.refundHours } : {}),
        blockEnabled: data.blockEnabled ?? false,
        blockWholeHouse: data.blockWholeHouse ?? false,
        blockedTableIds: data.blockedTableIds ?? [],
      })
      .returning();
  } catch (err) {
    // The address is unique per restaurant (a yearly event with the same name).
    if (isUniqueViolation(err)) return slugTaken(ctx.restaurantId, data.slug, startsAt);
    throw err;
  }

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
      "paymentMode",
      "blockEnabled",
      "blockWholeHouse",
    ]),
  });

  return Response.json(created, { status: 201 });
}
