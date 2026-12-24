import { and, eq, sql } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { calendarFeeds } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import type { AuditAction } from "@/lib/events/catalogue";
import { calendarFeedUrl } from "@/lib/integrations/calendar-feed";
import { authorize, type RestaurantContext } from "@/lib/permissions/authorize";

/**
 * The calendar feed of the person who asks, in the active restaurant.
 *
 *   GET     { feed: null | { url, showNames, createdAt, lastReadAt } }
 *   PUT     { showNames }  sets it up, or changes what it shows
 *   POST    a new address; the old one stops
 *   DELETE  ends it
 *
 * For people signed in to the restaurant themselves: a paired device, and
 * platform staff who only entered it, are told so with 409.
 */
async function person(): Promise<RestaurantContext | Response> {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const own = ctx.actor.kind === "session" && (ctx.via === "membership" || ctx.via === "organisation");
  return own ? ctx : apiError("CALENDAR_NEEDS_MEMBER");
}

const mine = (ctx: RestaurantContext) =>
  and(eq(calendarFeeds.restaurantId, ctx.restaurantId), eq(calendarFeeds.userId, ctx.user.id));

const answer = (feed: typeof calendarFeeds.$inferSelect | undefined) =>
  Response.json(
    {
      feed: feed
        ? { url: calendarFeedUrl(feed), showNames: feed.showNames, createdAt: feed.createdAt, lastReadAt: feed.lastReadAt }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );

const log = (ctx: RestaurantContext, action: AuditAction, id: string) =>
  recordEvent(ctx, { action, entity: { type: "calendar_feed", id } });

export async function GET() {
  const ctx = await person();
  if (ctx instanceof Response) return ctx;
  const [feed] = await db.select().from(calendarFeeds).where(mine(ctx)).limit(1);
  return answer(feed);
}

export async function PUT(request: NextRequest) {
  const ctx = await person();
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { showNames } = body;
  if (typeof showNames !== "boolean") {
    return validationError({ showNames: "Bitte wählen Sie, was der Kalender zeigt." });
  }
  const [{ inserted, ...feed }] = await db
    .insert(calendarFeeds)
    .values({ restaurantId: ctx.restaurantId, userId: ctx.user.id, showNames })
    .onConflictDoUpdate({ target: [calendarFeeds.restaurantId, calendarFeeds.userId], set: { showNames } })
    .returning({
      id: calendarFeeds.id,
      restaurantId: calendarFeeds.restaurantId,
      userId: calendarFeeds.userId,
      version: calendarFeeds.version,
      showNames: calendarFeeds.showNames,
      lastReadAt: calendarFeeds.lastReadAt,
      createdAt: calendarFeeds.createdAt,
      inserted: sql<boolean>`(xmax = 0)`,
    });
  await log(ctx, inserted ? "calendar.created" : "calendar.updated", feed.id);
  return answer(feed);
}

export async function POST() {
  const ctx = await person();
  if (ctx instanceof Response) return ctx;
  const [feed] = await db
    .update(calendarFeeds)
    .set({ version: sql`${calendarFeeds.version} + 1`, lastReadAt: null, createdAt: new Date() })
    .where(mine(ctx))
    .returning();
  if (!feed) return apiError("NOT_FOUND", { error: "Es ist kein Kalender-Abo eingerichtet." });
  await log(ctx, "calendar.renewed", feed.id);
  return answer(feed);
}

export async function DELETE() {
  const ctx = await person();
  if (ctx instanceof Response) return ctx;
  const [feed] = await db.delete(calendarFeeds).where(mine(ctx)).returning();
  if (feed) await log(ctx, "calendar.deleted", feed.id);
  return answer(undefined);
}
