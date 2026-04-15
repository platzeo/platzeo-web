import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests, restaurants, tables, reservationManageTokens } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import {
  sendBookingConfirmedEmail,
  sendBookingCancelledEmail,
} from "@/lib/email";
import { dispatchWebhook, type WebhookEvent } from "@/lib/webhooks";
import { appBaseUrl } from "@/lib/security";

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
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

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
        // Look up manage token for this reservation
        const [manageTokenRow] = await db
          .select()
          .from(reservationManageTokens)
          .where(eq(reservationManageTokens.reservationId, updated.id))
          .limit(1);

        const manageUrl = manageTokenRow
          ? `${appBaseUrl()}/${restaurant.slug}/manage?token=${encodeURIComponent(manageTokenRow.token)}`
          : undefined;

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
          manageUrl,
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
    const [tableRow] = await db
      .select({ status: tables.status })
      .from(tables)
      .where(eq(tables.id, updated.tableId));

    if (tableRow && tableRow.status !== "maintenance") {
      if (body.status === "seated") {
        await db
          .update(tables)
          .set({ status: "occupied" })
          .where(eq(tables.id, updated.tableId));
      } else if (body.status === "completed" || body.status === "cancelled" || body.status === "no_show") {
        await db
          .update(tables)
          .set({ status: "free" })
          .where(eq(tables.id, updated.tableId));
      }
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
