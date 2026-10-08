import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { guests, resources, resourceBookings, resourceBookingStatusEnum } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import { recordEvent, diff, touched, shortGuestName } from "@/lib/events";
import { shortDate } from "@/lib/events/diff";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";

/**
 * How the audit log names a booking: "A. Müller, Billardtisch, 12.10. 19:00 Uhr".
 * Works for a booking that was just deleted, and never fails the request.
 */
async function bookingLabel(booking: typeof resourceBookings.$inferSelect): Promise<string> {
  const when = `${shortDate(dateStrInTz(booking.startsAt))} ${timeStrInTz(booking.startsAt)} Uhr`;
  try {
    const [row] = await db
      .select({
        firstName: guests.firstName,
        lastName: guests.lastName,
        resourceName: resources.name,
      })
      .from(resources)
      .leftJoin(
        guests,
        and(eq(guests.id, booking.guestId), eq(guests.restaurantId, booking.restaurantId)),
      )
      .where(
        and(eq(resources.id, booking.resourceId), eq(resources.restaurantId, booking.restaurantId)),
      )
      .limit(1);
    return `${shortGuestName(row)}, ${row?.resourceName ?? "Aktivität"}, ${when}`;
  } catch {
    return `Buchung, ${when}`;
  }
}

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

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.id, id),
        eq(resourceBookings.restaurantId, ctx.restaurantId),
      ),
    )
    .limit(1);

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

  // Notes can hold personal data: that they changed is recorded, not what they say.
  const changes = [
    ...diff(before, updated, ["status", "partySize"]),
    ...touched(before, updated, ["notes"]),
  ];
  if (changes.length > 0) {
    const cancelled = updated.status === "cancelled" && before?.status !== "cancelled";
    await recordEvent(ctx, {
      action: cancelled ? "resource.booking.cancelled" : "resource.booking.updated",
      entity: { type: "resource_booking", id: updated.id, label: await bookingLabel(updated) },
      changes,
      realtime: { date: dateStrInTz(updated.startsAt) },
    });
  }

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

  await recordEvent(ctx, {
    action: "resource.booking.deleted",
    entity: { type: "resource_booking", id: deleted.id, label: await bookingLabel(deleted) },
    realtime: { date: dateStrInTz(deleted.startsAt) },
  });

  return Response.json({ success: true });
}
