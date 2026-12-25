import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tags } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { sameName, tagNamesLock, takenOnClash } from "@/lib/area-names";

const NAME_REQUIRED = "Bitte geben Sie einen Namen ein.";
const NAME_TOO_LONG = "Der Name darf höchstens 100 Zeichen lang sein.";
const NAME_TAKEN = "Es gibt bereits ein Merkmal mit diesem Namen.";
const SORT_INVALID = "Die Reihenfolge muss eine ganze Zahl sein.";

/** `sort_order` is a smallint: anything else used to end in a database error. */
function isSortOrder(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 32767;
}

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

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const name = typeof body.name === "string" ? body.name.trim() : "";

  if (!name) return validationError({ name: NAME_REQUIRED });
  if (name.length > 100) return validationError({ name: NAME_TOO_LONG });
  if (body.sortOrder !== undefined && !isSortOrder(body.sortOrder)) {
    return validationError({ sortOrder: SORT_INVALID });
  }

  // "Fenster" and "fenster" are one tag to the person who filters by it.
  // Check and write under one lock, so that two requests at the same moment
  // cannot both find the name free (S2RA-2).
  const sortOrder = isSortOrder(body.sortOrder) ? body.sortOrder : 0;
  // The unique index on the names (0068) answers a clash the check missed.
  const tag = await takenOnClash(() => db.transaction(async (tx) => {
    await tx.execute(tagNamesLock(ctx.restaurantId));
    const [clash] = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(
        and(eq(tags.restaurantId, ctx.restaurantId), sameName(tags.name, name)),
      )
      .limit(1);
    if (clash) return null;
    const [created] = await tx
      .insert(tags)
      .values({ restaurantId: ctx.restaurantId, name, sortOrder })
      .returning();
    return created;
  }));
  if (!tag || tag === "taken") return apiError("NAME_TAKEN", { error: NAME_TAKEN, errors: { name: NAME_TAKEN } });

  await recordEvent(ctx, {
    action: "tag.created",
    entity: { type: "tag", id: tag.id, label: tag.name },
  });

  return Response.json(tag, { status: 201 });
}
