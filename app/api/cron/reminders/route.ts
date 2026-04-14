import { db } from "@/lib/db";
import { reservations, guests, restaurants, reservationManageTokens } from "@/lib/db/schema";
import { eq, and, sql, isNull } from "drizzle-orm";
import { sendBookingReminderEmail } from "@/lib/email";

export async function GET(request: Request) {
  // Simple auth: require a secret token to prevent public access
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");

  if (token !== process.env.CRON_SECRET) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Find reservations for tomorrow that haven't been reminded yet
  // Exclude walkin and cancelled/no_show reservations
  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      restaurant: restaurants,
    })
    .from(reservations)
    .innerJoin(guests, eq(reservations.guestId, guests.id))
    .innerJoin(restaurants, eq(reservations.restaurantId, restaurants.id))
    .where(
      and(
        sql`${reservations.date} = CURRENT_DATE + INTERVAL '1 day'`,
        sql`${reservations.status} IN ('confirmed', 'pending')`,
        sql`${reservations.source} != 'walkin'`,
        isNull(reservations.reminderSentAt)
      )
    );

  let sent = 0;

  const host = request.headers.get("host") || "localhost:3000";
  const protocol = request.headers.get("x-forwarded-proto") || "http";

  for (const row of rows) {
    const { reservation, guest, restaurant } = row;

    // Look up existing manage token for this reservation
    const [manageTokenRow] = await db
      .select()
      .from(reservationManageTokens)
      .where(eq(reservationManageTokens.reservationId, reservation.id))
      .limit(1);

    const manageUrl = manageTokenRow
      ? `${protocol}://${host}/${restaurant.slug}/manage?token=${manageTokenRow.token}`
      : undefined;

    await sendBookingReminderEmail({
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurant.name,
      restaurantAddress: `${restaurant.address || ""}, ${restaurant.city || ""}`.replace(/^, |, $/g, ""),
      restaurantPhone: restaurant.phone || "",
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      manageUrl,
    });

    await db
      .update(reservations)
      .set({ reminderSentAt: new Date() })
      .where(eq(reservations.id, reservation.id));

    sent++;
  }

  return Response.json({ sent, total: rows.length });
}
