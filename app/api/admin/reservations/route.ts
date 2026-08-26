import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
  restaurants,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_OPS_ROLES } from "@/lib/api-auth";
import { adminReservationApiSchema, zodFieldErrors } from "@/lib/validations";
import { dispatchWebhook } from "@/lib/webhooks";

export async function GET(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const date = request.nextUrl.searchParams.get("date");
  if (!date) {
    return Response.json(
      { error: "date query parameter is required" },
      { status: 400 },
    );
  }

  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        eq(reservations.date, date),
      ),
    )
    .orderBy(reservations.time);

  const result = rows.map((r) => ({
    ...r.reservation,
    guest: r.guest,
    table: r.table,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_OPS_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();

  const parsed = adminReservationApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const { guestEmail, guestFirstName, guestLastName, date, time, partySize } =
    parsed.data;

  // Find or create guest
  let [guest] = await db
    .select()
    .from(guests)
    .where(
      and(eq(guests.restaurantId, restaurantId), eq(guests.email, guestEmail)),
    )
    .limit(1);

  if (!guest) {
    [guest] = await db
      .insert(guests)
      .values({
        restaurantId,
        firstName: guestFirstName,
        lastName: guestLastName,
        email: guestEmail,
        phone: parsed.data.guestPhone || "",
      })
      .returning();
    dispatchWebhook({
      restaurantId,
      event: "guest.created",
      data: { guest },
    });
  } else {
    // Update name/phone with the values entered in the form
    [guest] = await db
      .update(guests)
      .set({
        firstName: guestFirstName,
        lastName: guestLastName,
        ...(parsed.data.guestPhone ? { phone: parsed.data.guestPhone } : {}),
      })
      .where(eq(guests.id, guest.id))
      .returning();
  }

  // Resolve duration and buffer from restaurant settings if not provided
  const [restaurantRow] = await db
    .select({
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      bufferMinutes: restaurants.bufferMinutes,
      turnoverByPartySize: restaurants.turnoverByPartySize,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const turnoverByPartySize = restaurantRow?.turnoverByPartySize || {};
  const durationMinutes =
    parsed.data.durationMinutes ||
    turnoverByPartySize[String(partySize)] ||
    restaurantRow?.defaultTurnoverMinutes ||
    90;
  const bufferMinutes =
    parsed.data.bufferMinutes ?? restaurantRow?.bufferMinutes ?? 15;

  let tableId = parsed.data.tableId || null;
  let combinedTableIds = parsed.data.combinedTableIds || [];
  const requiredTagIds = parsed.data.requiredTagIds || [];

  if (tableId) {
    // Explicit table selected - verify it's free
    // If combined tables were specified, check all of them
    const tablesToCheck = combinedTableIds.length > 1 ? combinedTableIds : [tableId];
    for (const checkId of tablesToCheck) {
      const conflict = await checkTableConflict(
        restaurantId,
        checkId,
        date,
        time,
        durationMinutes,
        bufferMinutes,
      );
      if (conflict) {
        return Response.json(
          { error: `Tisch ist um diese Uhrzeit bereits belegt` },
          { status: 409 },
        );
      }
    }
  } else {
    // No table selected - auto-assign the smallest fitting available table
    const allTables = await db
      .select()
      .from(tablesSchema)
      .where(
        and(
          eq(tablesSchema.restaurantId, restaurantId),
          sql`${tablesSchema.status} != 'maintenance'`,
        ),
      );

    const hasTagReq = requiredTagIds.length > 0;
    const hasAllTags = (t: (typeof allTables)[number]) => {
      const tableTags = (t.tags as string[] | null) || [];
      return requiredTagIds.every((id) => tableTags.includes(id));
    };

    const capacityMatches = allTables
      .filter((t) => t.maxCapacity >= partySize && t.minCapacity <= partySize)
      .sort((a, b) => {
        // Prefer tag-matching tables when requiredTagIds is set,
        // then smallest fitting capacity.
        if (hasTagReq) {
          const ta = hasAllTags(a) ? 0 : 1;
          const tb = hasAllTags(b) ? 0 : 1;
          if (ta !== tb) return ta - tb;
        }
        return a.maxCapacity - b.maxCapacity;
      });

    if (capacityMatches.length === 0) {
      const anyTooSmall = allTables.some((t) => t.maxCapacity < partySize);
      const anyTooLarge = allTables.some((t) => t.minCapacity > partySize);
      if (anyTooSmall && !anyTooLarge) {
        return Response.json(
          {
            error: `Kein Tisch verfügbar – alle Tische sind für ${partySize} Personen zu klein`,
          },
          { status: 409 },
        );
      }
      if (anyTooLarge && !anyTooSmall) {
        return Response.json(
          {
            error: `Kein Tisch verfügbar – alle Tische haben eine zu hohe Mindestkapazität für ${partySize} Personen`,
          },
          { status: 409 },
        );
      }
      return Response.json(
        { error: `Kein passender Tisch für ${partySize} Personen vorhanden` },
        { status: 409 },
      );
    }

    for (const table of capacityMatches) {
      const conflict = await checkTableConflict(
        restaurantId,
        table.id,
        date,
        time,
        durationMinutes,
        bufferMinutes,
      );
      if (!conflict) {
        tableId = table.id;
        break;
      }
    }

    if (!tableId) {
      return Response.json(
        {
          error: `Alle passenden Tische sind am ${date} um ${time} Uhr bereits belegt`,
        },
        { status: 409 },
      );
    }
  }

  const [reservation] = await db
    .insert(reservations)
    .values({
      restaurantId,
      guestId: guest.id,
      tableId,
      combinedTableIds: combinedTableIds.length > 1 ? combinedTableIds : [],
      date,
      time,
      partySize,
      durationMinutes,
      status: parsed.data.status || "confirmed",
      occasion: parsed.data.occasion || null,
      notes: parsed.data.notes || null,
      source: parsed.data.source || "phone",
    })
    .returning();

  dispatchWebhook({
    restaurantId,
    event: "reservation.created",
    data: { reservation, guest },
  });

  return Response.json({ ...reservation, guest }, { status: 201 });
}

async function checkTableConflict(
  restaurantId: string,
  tableId: string,
  date: string,
  time: string,
  durationMinutes: number,
  bufferMinutes: number,
): Promise<boolean> {
  // Check direct table assignment OR table appearing in combinedTableIds
  const conflicts = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        eq(reservations.date, date),
        sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
        // Match either direct tableId or inside combinedTableIds array
        sql`(${reservations.tableId} = ${tableId} OR ${reservations.combinedTableIds}::jsonb @> ${JSON.stringify([tableId])}::jsonb)`,
        // Check time overlap: new reservation's start < existing end AND new reservation's end > existing start
        sql`${reservations.time}::time < (${time}::time + ${durationMinutes + bufferMinutes} * interval '1 minute')`,
        sql`(${reservations.time}::time + ${reservations.durationMinutes} * interval '1 minute' + ${bufferMinutes} * interval '1 minute') > ${time}::time`,
      ),
    )
    .limit(1);

  return conflicts.length > 0;
}
