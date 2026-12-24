import { and, eq, ne } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { diff, recordEvent } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { shownChannel, updateChannelSchema } from "../_lib";

type Params = { params: Promise<{ id: string }> };

const gone = () => apiError("NOT_FOUND", { error: "Diesen Kanal gibt es nicht (mehr)." });
const channel = (id: string, restaurantId: string) =>
  and(eq(webhooks.id, id), eq(webhooks.restaurantId, restaurantId), ne(webhooks.kind, "webhook"));

/** PATCH { name?, topics?, includeNames? } */
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return gone();
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = updateChannelSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { name, topics, includeNames } = parsed.data;

  const [before] = await db.select().from(webhooks).where(channel(id, ctx.restaurantId)).limit(1);
  if (!before) return gone();
  const [row] = await db
    .update(webhooks)
    .set({ name, events: topics, includeNames, updatedAt: new Date() })
    .where(channel(id, ctx.restaurantId))
    .returning();
  if (!row) return gone();
  await recordEvent(ctx, {
    action: "channel.updated",
    entity: { type: "webhook", id: row.id, label: row.name },
    changes: diff(before, row, ["name", "events", "includeNames"]),
  });
  return Response.json(shownChannel(row));
}

/** DELETE: nothing more is sent, the log of the channel goes with it. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return gone();
  const [row] = await db.delete(webhooks).where(channel(id, ctx.restaurantId)).returning();
  if (!row) return gone();
  await recordEvent(ctx, { action: "channel.deleted", entity: { type: "webhook", id: row.id, label: row.name } });
  return Response.json({ success: true, id: row.id });
}
