/**
 * POST { time?, tableIds? }: offer a free table to somebody on the waitlist,
 * at the start that fits best or at `time`. Where only seats are free, not a
 * table for the party, `tableIds` says which tables to hold; an empty list
 * offers the seats without one. DELETE: take the offer back.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { apiError, isUuid } from "@/lib/api-errors";
import { BookingConflictError } from "@/lib/availability";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { endOffer, offerTable } from "@/lib/waitlist";

const GONE = "Dieser Eintrag steht nicht mehr auf der Warteliste.";
const REFUSED = {
  full: "WAITLIST_NO_TABLE",
  too_late: "WAITLIST_NO_TABLE",
  pick_tables: "WAITLIST_PICK_TABLES",
  invalid_table: "INVALID_TABLE",
  table_taken: "TABLE_NOT_AVAILABLE",
} as const;
const tablesSchema = z.array(z.string().uuid()).max(8).optional();
type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const ctx = await authorize("reservations.create");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return notFound(GONE);
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, ctx.restaurantId)).limit(1);
  if (!restaurant) return notFound(GONE);
  const body = (await request.json().catch(() => null)) as { time?: unknown; tableIds?: unknown } | null;
  if (body?.time !== undefined && !/^\d{2}:\d{2}$/.test(String(body.time))) return apiError("INVALID_PARAMETER", { parameter: "time" });
  const picked = tablesSchema.safeParse(body?.tableIds);
  if (!picked.success) return apiError("INVALID_PARAMETER", { parameter: "tableIds" });
  try {
    const result = await offerTable(restaurant, id, ctx, {
      at: body?.time === undefined ? undefined : String(body.time),
      tables: picked.data && [...new Set(picked.data)],
    });
    if (!result.ok) return result.reason === "gone" ? notFound(GONE) : apiError(REFUSED[result.reason]);
    const { time, offeredUntil } = result.reservation;
    return Response.json({ time: time.slice(0, 5), until: offeredUntil });
  } catch (err) {
    // The plan has no reservation left, as for a guest who books online.
    if (err instanceof BookingConflictError) return apiError("WAITLIST_NO_QUOTA");
    throw err;
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await authorize("reservations.cancel");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  if (!isUuid(id) || !(await endOffer(ctx.restaurantId, id, ctx))) return notFound("Dieses Angebot besteht nicht mehr.");
  return Response.json({ ok: true });
}
