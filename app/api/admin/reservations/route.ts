import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
  restaurants,
} from "@/lib/db/schema";
import { eq, and, sql, inArray, getTableColumns } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { canSeeReservationDate, guestOnReservation } from "@/lib/permissions/day-plan";
import { adminReservationApiSchema, zodFieldErrors } from "@/lib/validations";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordReservationCreated } from "@/lib/events";
import {
  BookingConflictError,
  bookingLock,
  tableHasConflict,
  timeToMinutes,
  type MinuteInterval,
} from "@/lib/availability";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const date = request.nextUrl.searchParams.get("date");
  if (!date) {
    return Response.json(
      { error: "date query parameter is required" },
      { status: 400 },
    );
  }
  // Day plan: without reservations.read_all only today is visible.
  if (!canSeeReservationDate(ctx, date)) {
    return Response.json([]);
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
    guest: guestOnReservation(ctx, r.guest),
    table: r.table,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("reservations.create");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await request.json();

  const parsed = adminReservationApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const { guestFirstName, guestLastName, date, time, partySize } = parsed.data;
  const guestEmail = parsed.data.guestEmail.trim().toLowerCase();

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

  const requestedTableId = parsed.data.tableId || null;
  const requestedCombined = parsed.data.combinedTableIds || [];
  const requiredTagIds = parsed.data.requiredTagIds || [];

  // Cross-tenant write guard: every explicitly referenced table must belong
  // to this restaurant (mirrors the PATCH handler).
  const referencedIds = [
    ...new Set([...(requestedTableId ? [requestedTableId] : []), ...requestedCombined]),
  ];
  if (referencedIds.some((id) => !UUID_RE.test(id))) {
    return Response.json({ error: "Invalid table" }, { status: 400 });
  }
  if (referencedIds.length > 0) {
    const owned = await db
      .select({ id: tablesSchema.id })
      .from(tablesSchema)
      .where(
        and(
          eq(tablesSchema.restaurantId, restaurantId),
          inArray(tablesSchema.id, referencedIds),
        ),
      );
    if (owned.length !== referencedIds.length) {
      return Response.json({ error: "Invalid table" }, { status: 400 });
    }
  }

  const slotStart = timeToMinutes(time);
  const slot: MinuteInterval = {
    start: slotStart,
    end: slotStart + durationMinutes + bufferMinutes,
  };

  let created: {
    reservation: typeof reservations.$inferSelect;
    guest: typeof guests.$inferSelect;
    isNewGuest: boolean;
  };

  try {
    created = await db.transaction(async (tx) => {
      // Serialise with every other booking for this restaurant + date so the
      // conflict check and the insert are atomic.
      await tx.execute(bookingLock(restaurantId, date));

      // Reservations that still hold a table on this date, compared in
      // integer minutes (unwrapped) so a booking that runs past midnight is
      // handled the same way as in the public booking flow.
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
            eq(reservations.date, date),
            sql`${reservations.status} NOT IN ('cancelled', 'no_show')`,
          ),
        );

      let tableId = requestedTableId;
      let combinedTableIds = requestedCombined;

      if (tableId) {
        // Explicit table selected - verify it's free
        // If combined tables were specified, check all of them
        const tablesToCheck =
          combinedTableIds.length > 1 ? combinedTableIds : [tableId];
        for (const checkId of tablesToCheck) {
          if (tableHasConflict(checkId, slot, dayReservations, bufferMinutes)) {
            throw new BookingConflictError("Tisch ist um diese Uhrzeit bereits belegt");
          }
        }
      } else {
        combinedTableIds = [];
        // No table selected - auto-assign the smallest fitting available table
        const allTables = await tx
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
            throw new BookingConflictError(
              `Kein Tisch verfügbar – alle Tische sind für ${partySize} Personen zu klein`,
            );
          }
          if (anyTooLarge && !anyTooSmall) {
            throw new BookingConflictError(
              `Kein Tisch verfügbar – alle Tische haben eine zu hohe Mindestkapazität für ${partySize} Personen`,
            );
          }
          throw new BookingConflictError(
            `Kein passender Tisch für ${partySize} Personen vorhanden`,
          );
        }

        for (const table of capacityMatches) {
          if (!tableHasConflict(table.id, slot, dayReservations, bufferMinutes)) {
            tableId = table.id;
            break;
          }
        }

        if (!tableId) {
          throw new BookingConflictError(
            `Alle passenden Tische sind am ${date} um ${time} Uhr bereits belegt`,
          );
        }
      }

      // Find or create guest atomically; the form's name/phone win for
      // existing guests (staff just typed them in).
      const [guestRow] = await tx
        .insert(guests)
        .values({
          restaurantId,
          firstName: guestFirstName,
          lastName: guestLastName,
          email: guestEmail,
          phone: parsed.data.guestPhone || "",
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: {
            firstName: guestFirstName,
            lastName: guestLastName,
            ...(parsed.data.guestPhone ? { phone: parsed.data.guestPhone } : {}),
            updatedAt: new Date(),
          },
        })
        .returning({
          ...getTableColumns(guests),
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const { inserted, ...guest } = guestRow;

      const [reservation] = await tx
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

      await recordReservationCreated(ctx, { reservation, guest }, tx);

      return { reservation, guest, isNewGuest: inserted };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const { reservation, guest, isNewGuest } = created;

  if (isNewGuest) {
    dispatchWebhook({
      restaurantId,
      event: "guest.created",
      data: { guest },
    });
  }

  dispatchWebhook({
    restaurantId,
    event: "reservation.created",
    data: { reservation, guest },
  });

  return Response.json({ ...reservation, guest }, { status: 201 });
}
