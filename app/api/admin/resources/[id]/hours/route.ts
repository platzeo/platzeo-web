import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { recordEvent } from "@/lib/events";
import { hoursChanges } from "@/lib/events/hours";
import { apiError, isUuid, readJson } from "@/lib/api-errors";
import { loadHours, parseHours, replaceHours } from "../../_lib/hours";

const NOT_FOUND = { error: "Aktivität nicht gefunden" };

async function ensureOwned(id: string, restaurantId: string) {
  if (!isUuid(id)) return undefined;
  const [row] = await db
    .select({ id: resources.id, name: resources.name })
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

/** The activity's own opening hours. Times without seconds; an end past midnight is "25:00". */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const owned = await ensureOwned(id, ctx.restaurantId);
  if (!owned) return apiError("NOT_FOUND", NOT_FOUND);

  return Response.json(await loadHours(id));
}

/**
 * Replaces the hours. All rows are checked first (lib/resource-slots.ts) and
 * then written in one transaction: either the new set is stored, or the old
 * one stays.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const owned = await ensureOwned(id, ctx.restaurantId);
  if (!owned) return apiError("NOT_FOUND", NOT_FOUND);

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const hours = parseHours(body.hours);
  if (hours instanceof Response) return hours;

  // The hours as they were, for the audit entry.
  const before = await loadHours(id);

  try {
    await db.transaction((tx) => replaceHours(tx, id, hours));
  } catch (err) {
    console.error("replacing resource hours failed", err);
    return apiError("INTERNAL_ERROR");
  }

  await recordEvent(ctx, {
    action: "resource.hours.updated",
    entity: { type: "resource", id: owned.id, label: owned.name },
    changes: hoursChanges(before, hours),
  });

  return Response.json(await loadHours(id));
}
