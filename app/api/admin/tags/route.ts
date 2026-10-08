import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { recordEvent } from "@/lib/events";

export async function GET() {
  const ctx = await authorize("tables.read");
  if (ctx instanceof Response) return ctx;

  const result = await db
    .select()
    .from(tags)
    .where(eq(tags.restaurantId, ctx.restaurantId))
    .orderBy(tags.sortOrder);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const body = await request.json();
  const name = typeof body.name === "string" ? body.name.trim() : "";

  if (!name) {
    return Response.json({ error: "name is required" }, { status: 400 });
  }
  if (name.length > 100) {
    return Response.json({ error: "name too long" }, { status: 400 });
  }

  const existing = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.restaurantId, ctx.restaurantId), eq(tags.name, name)))
    .limit(1);
  if (existing.length > 0) {
    return Response.json({ error: "Tag mit diesem Namen existiert bereits" }, { status: 409 });
  }

  const [tag] = await db
    .insert(tags)
    .values({
      restaurantId: ctx.restaurantId,
      name,
      sortOrder: body.sortOrder ?? 0,
    })
    .returning();

  await recordEvent(ctx, {
    action: "tag.created",
    entity: { type: "tag", id: tag.id, label: tag.name },
  });

  return Response.json(tag, { status: 201 });
}
