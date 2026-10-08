import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { resourceBookings, resourceBookingStatusEnum } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";

const patchSchema = z.object({
  status: z.enum(resourceBookingStatusEnum.enumValues).optional(),
  notes: z.string().max(2000).nullable().optional(),
  partySize: z.number().int().min(1).max(500).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.bookings.update");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Eingabe", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const updates: Partial<typeof resourceBookings.$inferInsert> = { updatedAt: new Date() };
  if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;
  if (parsed.data.status !== undefined) updates.status = parsed.data.status;
  if (parsed.data.partySize !== undefined) updates.partySize = parsed.data.partySize;

  const [updated] = await db
    .update(resourceBookings)
    .set(updates)
    .where(
      and(
        eq(resourceBookings.id, id),
        eq(resourceBookings.restaurantId, ctx.restaurantId),
      ),
    )
    .returning();

  if (!updated) return notFound("Not found");
  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.bookings.delete");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const [deleted] = await db
    .delete(resourceBookings)
    .where(
      and(
        eq(resourceBookings.id, id),
        eq(resourceBookings.restaurantId, ctx.restaurantId),
      ),
    )
    .returning();

  if (!deleted) return notFound("Not found");
  return Response.json({ success: true });
}
