import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { reservations, guests, restaurants, tables } from "@/lib/db/schema";
import { eq, and, inArray, ne, sql } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_OPS_ROLES } from "@/lib/api-auth";
import {
  sendBookingConfirmedEmail,
  sendBookingCancelledEmail,
} from "@/lib/email";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";
import { zodFieldErrors } from "@/lib/validations";
import {
  BookingConflictError,
  bookingLock,
  tableHasConflict,
  timeToMinutes,
} from "@/lib/availability";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { id } = await params;

  const [row] = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tables,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tables, eq(reservations.tableId, tables.id))
    .where(
      and(
        eq(reservations.id, id),
        eq(reservations.restaurantId, restaurantId),
      ),
    )
    .limit(1);

  if (!row) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json({
    ...row.reservation,
    guest: row.guest,
    table: row.table,
  });
}

const RESERVATION_STATUSES = [
  "pending",
  "confirmed",
  "seated",
  "completed",
  "cancelled",
  "no_show",
] as const;

const patchSchema = z
  .object({
    status: z.enum(RESERVATION_STATUSES).optional(),
    tableId: z.string().uuid().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    time: z
      .string()
      .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Ungültiges Zeitformat (HH:MM)")
      .refine((v) => {
        const [h, m] = v.split(":").map(Number);
        return h >= 0 && h <= 23 && m >= 0 && m <= 59;
      }, "Stunden 00–23, Minuten 00–59")
      .optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datumsformat").optional(),
    partySize: z.number().int().min(1).max(50).optional(),
    durationMinutes: z.number().int().min(15).max(24 * 60).optional(),
    occasion: z.string().max(100).nullable().optional(),
  })
  .strip();

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const { id } = await params;
  const body = await request.json();

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }
  const data = parsed.data;

  const [existing] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId)))
    .limit(1);
  if (!existing) {
    return Response.json({ error: "Reservation not found" }, { status: 404 });
  }

  const updates: Partial<typeof reservations.$inferInsert> = { updatedAt: new Date() };
  if (data.status !== undefined) updates.status = data.status;
  if (data.tableId !== undefined) updates.tableId = data.tableId;
  if (data.notes !== undefined) updates.notes = data.notes;
  if (data.time !== undefined) updates.time = data.time.slice(0, 5);
  if (data.date !== undefined) updates.date = data.date;
  if (data.partySize !== undefined) updates.partySize = data.partySize;
  if (data.durationMinutes !== undefined) updates.durationMinutes = data.durationMinutes;
  if (data.occasion !== undefined) updates.occasion = data.occasion;

  // Cross-tenant write guard: a malicious caller must not be able to
  // assign a reservation to a table that belongs to another restaurant.
  if (data.tableId) {
    const [tableOwner] = await db
      .select({ restaurantId: tables.restaurantId })
      .from(tables)
      .where(eq(tables.id, data.tableId))
      .limit(1);
    if (!tableOwner || tableOwner.restaurantId !== restaurantId) {
      return Response.json({ error: "Invalid table" }, { status: 400 });
    }
  }

  // The resulting slot after this update.
  const nextDate = updates.date ?? existing.date;
  const nextTime = (updates.time ?? existing.time).slice(0, 5);
  const nextDuration = updates.durationMinutes ?? existing.durationMinutes;
  const nextTableId =
    updates.tableId !== undefined ? updates.tableId : existing.tableId;
  const nextStatus = updates.status ?? existing.status;
  const combinedTableIds = (existing.combinedTableIds as string[] | null) ?? [];

  const slotChanged =
    nextDate !== existing.date ||
    nextTime !== existing.time.slice(0, 5) ||
    nextDuration !== existing.durationMinutes ||
    nextTableId !== existing.tableId;
  const holdsTable =
    nextTableId != null && nextStatus !== "cancelled" && nextStatus !== "no_show";
  const needsConflictCheck = slotChanged && holdsTable;

  let updated: typeof reservations.$inferSelect | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      if (needsConflictCheck) {
        await tx.execute(bookingLock(restaurantId, nextDate));

        const [restaurantRow] = await tx
          .select({ bufferMinutes: restaurants.bufferMinutes })
          .from(restaurants)
          .where(eq(restaurants.id, restaurantId))
          .limit(1);
        const bufferMinutes = restaurantRow?.bufferMinutes ?? 15;

        const dayReservations = await tx
          .select({
            id: reservations.id,
            tableId: reservations.tableId,
            combinedTableIds: reservations.combinedTableIds,
            time: reservations.time,
            durationMinutes: reservations.durationMinutes,
          })
          .from(reservations)
          .where(
            and(
              eq(reservations.restaurantId, restaurantId),
              eq(reservations.date, nextDate),
              ne(reservations.id, id),
              sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
            ),
          );

        const start = timeToMinutes(nextTime);
        const slot = { start, end: start + nextDuration + bufferMinutes };
        const tablesToCheck = [
          ...new Set([nextTableId as string, ...combinedTableIds]),
        ];
        for (const checkId of tablesToCheck) {
          if (tableHasConflict(checkId, slot, dayReservations, bufferMinutes, id)) {
            throw new BookingConflictError("Tisch ist um diese Uhrzeit bereits belegt");
          }
        }
      }

      const [row] = await tx
        .update(reservations)
        .set(updates)
        .where(
          and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId))
        )
        .returning();

      if (row && data.status === "no_show" && existing.status !== "no_show") {
        await tx
          .update(guests)
          .set({ noShowCount: sql`${guests.noShowCount} + 1`, updatedAt: new Date() })
          .where(eq(guests.id, row.guestId));
      }

      return row;
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  if (!updated) {
    return Response.json({ error: "Reservation not found" }, { status: 404 });
  }

  const statusChanged = data.status !== undefined && data.status !== existing.status;

  // Send email on status change (skip walkin reservations)
  if (statusChanged && updated.source !== "walkin") {
    if (updated.status === "confirmed" || updated.status === "cancelled") {
      const [guest] = await db
        .select()
        .from(guests)
        .where(eq(guests.id, updated.guestId))
        .limit(1);
      const [restaurant] = await db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, updated.restaurantId))
        .limit(1);

      if (guest && restaurant) {
        // Manage tokens are stored hashed at rest, so we can't reconstruct
        // the raw URL here. The guest received it in the original booking
        // confirmation email.
        const emailParams = {
          guestEmail: guest.email,
          guestFirstName: guest.firstName,
          guestLastName: guest.lastName,
          restaurantName: restaurant.name,
          restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
          restaurantPhone: restaurant.phone || "",
          date: updated.date,
          time: updated.time,
          partySize: updated.partySize,
          lang: restaurant.bookingLanguage,
          occasion: updated.occasion,
          notes: updated.notes,
          customFields: updated.customFields,
        };

        if (updated.status === "confirmed") {
          sendBookingConfirmedEmail(emailParams);
        } else {
          sendBookingCancelledEmail(emailParams);
        }
      }
    }
  }

  // Auto-update table status based on reservation status (skip maintenance tables)
  if (statusChanged && updated.tableId) {
    const affectedTableIds = [
      updated.tableId,
      ...((updated.combinedTableIds as string[] | null) ?? []),
    ];

    if (updated.status === "seated") {
      await db
        .update(tables)
        .set({ status: "occupied" })
        .where(
          and(
            inArray(tables.id, affectedTableIds),
            ne(tables.status, "maintenance"),
          ),
        );
    } else if (
      updated.status === "completed" ||
      updated.status === "cancelled" ||
      updated.status === "no_show"
    ) {
      await db
        .update(tables)
        .set({ status: "free" })
        .where(
          and(
            inArray(tables.id, affectedTableIds),
            ne(tables.status, "maintenance"),
          ),
        );
    }
  }

  dispatchWebhook({
    restaurantId,
    event: "reservation.updated",
    data: { reservation: updated },
  });

  if (statusChanged) {
    const statusEventMap: Record<string, WebhookEvent> = {
      confirmed: "reservation.confirmed",
      cancelled: "reservation.cancelled",
      seated: "reservation.seated",
      completed: "reservation.completed",
      no_show: "reservation.no_show",
    };
    const specific = statusEventMap[updated.status];
    if (specific) {
      dispatchWebhook({
        restaurantId,
        event: specific,
        data: { reservation: updated },
      });
    }
  }

  return Response.json(updated);
}
