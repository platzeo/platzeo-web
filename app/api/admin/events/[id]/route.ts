import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { events, tables } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { eventUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { recordEvent, diff, touched } from "@/lib/events";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!row) return notFound("Not found");
  return Response.json(row);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const body = await request.json();

  const parsed = eventUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (data.title !== undefined) updates.title = data.title;
  if (data.slug !== undefined) updates.slug = data.slug;
  if (data.description !== undefined) updates.description = data.description;
  if (data.imageUrl !== undefined) updates.imageUrl = data.imageUrl;
  if (data.startsAt !== undefined) updates.startsAt = new Date(data.startsAt);
  if (data.endsAt !== undefined) updates.endsAt = new Date(data.endsAt);
  if (data.published !== undefined) updates.published = data.published;
  if (data.signupEnabled !== undefined)
    updates.signupEnabled = data.signupEnabled;
  if (data.signupCapacity !== undefined)
    updates.signupCapacity = data.signupCapacity;
  if (data.signupClosesAt !== undefined)
    updates.signupClosesAt = data.signupClosesAt
      ? new Date(data.signupClosesAt)
      : null;
  if (data.signupPriceCents !== undefined)
    updates.signupPriceCents = data.signupPriceCents;
  if (data.blockEnabled !== undefined) updates.blockEnabled = data.blockEnabled;
  if (data.blockWholeHouse !== undefined)
    updates.blockWholeHouse = data.blockWholeHouse;
  if (data.blockedTableIds !== undefined)
    updates.blockedTableIds = data.blockedTableIds;

  if (
    updates.startsAt &&
    updates.endsAt &&
    (updates.endsAt as Date) <= (updates.startsAt as Date)
  ) {
    return Response.json(
      { error: "Endzeit muss nach Startzeit liegen" },
      { status: 400 },
    );
  }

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

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, ctx.restaurantId)))
    .limit(1);

  const [updated] = await db
    .update(events)
    .set(updates)
    .where(and(eq(events.id, id), eq(events.restaurantId, ctx.restaurantId)))
    .returning();

  if (!updated) return notFound("Not found");

  await recordEvent(ctx, {
    action: "event.updated",
    entity: { type: "event", id: updated.id, label: updated.title },
    changes: [
      ...diff(before, updated, [
        "title",
        "slug",
        "startsAt",
        "endsAt",
        "published",
        "signupEnabled",
        "signupCapacity",
        "signupClosesAt",
        "signupPriceCents",
        "blockEnabled",
        "blockWholeHouse",
      ]),
      // A long text, an image path and a list of table ids: changed, no values.
      ...touched(before, updated, ["description", "imageUrl", "blockedTableIds"]),
    ],
  });

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const [deleted] = await db
    .delete(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return notFound("Not found");

  await recordEvent(ctx, {
    action: "event.deleted",
    entity: { type: "event", id: deleted.id, label: deleted.title },
  });

  return Response.json({ success: true });
}
