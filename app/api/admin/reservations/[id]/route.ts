import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests, restaurants, tables } from "@/lib/db/schema";
import { eq, and, inArray, ne } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_OPS_ROLES } from "@/lib/api-auth";
import {
  sendBookingConfirmedEmail,
  sendBookingCancelledEmail,
} from "@/lib/email";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";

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

  const allowedFields = [
    "status",
    "tableId",
    "notes",
    "time",
    "date",
    "partySize",
    "durationMinutes",
    "occasion",
  ] as const;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  // Cross-tenant write guard: a malicious caller must not be able to
  // assign a reservation to a table that belongs to another restaurant.
  if (body.tableId !== undefined && body.tableId !== null) {
    const [tableOwner] = await db
      .select({ restaurantId: tables.restaurantId })
      .from(tables)
      .where(eq(tables.id, body.tableId))
      .limit(1);
    if (!tableOwner || tableOwner.restaurantId !== restaurantId) {
      return Response.json({ error: "Invalid table" }, { status: 400 });
    }
  }

  const validStatuses = new Set([
    "pending",
    "confirmed",
    "seated",
    "completed",
    "cancelled",
    "no_show",
  ]);
  if (body.status !== undefined && !validStatuses.has(body.status)) {
    return Response.json({ error: "Invalid status" }, { status: 400 });
  }

  const [updated] = await db
    .update(reservations)
    .set(updates)
    .where(
      and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId))
    )
    .returning();

  if (!updated) {
    return Response.json({ error: "Reservation not found" }, { status: 404 });
  }

  // Send email on status change (skip walkin reservations)
  if (body.status && updated.source !== "walkin") {
    if (body.status === "confirmed" || body.status === "cancelled") {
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
        };

        if (body.status === "confirmed") {
          sendBookingConfirmedEmail(emailParams);
        } else {
          sendBookingCancelledEmail(emailParams);
        }
      }
    }
  }

  // Auto-update table status based on reservation status (skip maintenance tables)
  if (body.status && updated.tableId) {
    const affectedTableIds = [
      updated.tableId,
      ...((updated.combinedTableIds as string[] | null) ?? []),
    ];

    if (body.status === "seated") {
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
      body.status === "completed" ||
      body.status === "cancelled" ||
      body.status === "no_show"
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

  if (body.status) {
    const statusEventMap: Record<string, WebhookEvent> = {
      confirmed: "reservation.confirmed",
      cancelled: "reservation.cancelled",
      seated: "reservation.seated",
      completed: "reservation.completed",
      no_show: "reservation.no_show",
    };
    const specific = statusEventMap[body.status];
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
