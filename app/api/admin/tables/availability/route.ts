import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import {
  reservations,
  tables as tablesSchema,
  areas as areasSchema,
  restaurants,
} from "@/lib/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import {
  MINUTES_PER_DAY,
  datesInReach,
  hoursOfDay,
  minutesToTime,
  relativeToDate,
  startLimitAt,
  timeToMinutes,
} from "@/lib/availability";
import { loadOpening } from "@/lib/closures";
import { HOLDING_STATUSES, reservationTableIds, rightNow, tableBlock } from "@/lib/table-state";
import { isDateStr } from "@/lib/dates";
import { tableCombinations } from "@/lib/table-combinations";

/**
 * GET /api/admin/tables/availability?date=YYYY-MM-DD&time=HH:MM&partySize=N
 *
 * Returns all tables with their booking status for the given date/time,
 * plus upcoming reservations within the warning window and combination groups.
 *
 * "Booked" follows the one rule in lib/table-state.ts, the same one that
 * creating and changing a reservation enforce, so a picker never offers a
 * table the server would refuse. `exclude=<reservation id>` leaves that
 * reservation out: the edit form asks where else it could go.
 *
 * `startLimit` is set where online bookings are limited per start time: the
 * start time the asked one belongs to, the limit and the guests who arrive
 * then already. The limit refuses nothing here.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("tables.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  const date = request.nextUrl.searchParams.get("date");
  const time = request.nextUrl.searchParams.get("time");
  const partySizeStr = request.nextUrl.searchParams.get("partySize");
  const excludeId = request.nextUrl.searchParams.get("exclude");

  if (!date || !time) {
    return apiError("MISSING_PARAMETER", { error: "Bitte geben Sie Datum und Uhrzeit an (date, time)." });
  }
  // Real values only: anything else reached the database and came back as a 500.
  if (!isDateStr(date)) {
    return apiError("INVALID_PARAMETER", {
      error: "Das Datum muss ein Kalendertag im Format JJJJ-MM-TT sein (date).",
      parameter: "date",
    });
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) {
    return apiError("INVALID_PARAMETER", {
      error: "Die Uhrzeit muss im Format HH:MM angegeben werden (time).",
      parameter: "time",
    });
  }
  if (partySizeStr !== null && !/^\d{1,3}$/.test(partySizeStr)) {
    return apiError("INVALID_PARAMETER", {
      error: "Die Personenzahl muss eine ganze Zahl sein (partySize).",
      parameter: "partySize",
    });
  }
  if (excludeId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(excludeId)) {
    return apiError("INVALID_PARAMETER", {
      error: "Die Kennung der Reservierung ist ungültig (exclude).",
      parameter: "exclude",
    });
  }

  const partySize = partySizeStr ? parseInt(partySizeStr, 10) : 0;

  // Fetch restaurant settings
  const [restaurant] = await db
    .select({
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      bufferMinutes: restaurants.bufferMinutes,
      turnoverByPartySize: restaurants.turnoverByPartySize,
      tableWarningMinutes: restaurants.tableWarningMinutes,
      slotIntervalMinutes: restaurants.slotIntervalMinutes,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const durationMinutes =
    restaurant?.turnoverByPartySize?.[String(partySize)] ||
    restaurant?.defaultTurnoverMinutes ||
    90;
  const bufferMinutes = restaurant?.bufferMinutes ?? 15;
  const warningMinutes = restaurant?.tableWarningMinutes ?? 30;

  // Fetch all tables with areas, and the hours of the day
  const [allTables, opening] = await Promise.all([
    db
      .select({
        table: tablesSchema,
        areaName: areasSchema.name,
      })
      .from(tablesSchema)
      .leftJoin(
        areasSchema,
        and(eq(tablesSchema.areaId, areasSchema.id), eq(areasSchema.restaurantId, restaurantId)),
      )
      .where(eq(tablesSchema.restaurantId, restaurantId))
      .orderBy(tablesSchema.sortOrder, tablesSchema.name),
    loadOpening({ id: restaurantId }, date),
  ]);

  // Fetch all active reservations for this date (exclude ones that no longer
  // hold the table), and those of the evening before and the next morning:
  // a party that sat down at 23:30 still has its table after midnight.
  const allDayReservations = relativeToDate(
    await db
      .select({
        id: reservations.id,
        date: reservations.date,
        tableId: reservations.tableId,
        combinedTableIds: reservations.combinedTableIds,
        time: reservations.time,
        durationMinutes: reservations.durationMinutes,
        partySize: reservations.partySize,
        status: reservations.status,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          inArray(reservations.date, datesInReach(date)),
          inArray(reservations.status, [...HOLDING_STATUSES]),
        ),
      ),
    date,
  );
  const excluded = excludeId ? allDayReservations.find((r) => r.id === excludeId) : undefined;
  const dayReservations = excluded
    ? allDayReservations.filter((r) => r.id !== excluded.id)
    : allDayReservations;
  // A seated party is the reason its own tables are not free right now.
  const ownTableIds = excluded?.status === "seated" ? reservationTableIds(excluded) : [];
  const now = rightNow();
  const turnoverMinutes = restaurant?.defaultTurnoverMinutes || 90;

  // Times are integer minutes since midnight (unwrapped, see lib/availability)
  const requestedStart = timeToMinutes(time);
  const requestedEnd = requestedStart + durationMinutes + bufferMinutes;
  const requestedSlot = { start: requestedStart, end: requestedEnd };

  // Build a map of table ID → table data for combo lookups
  const tableMap = new Map(allTables.map(({ table }) => [table.id, table]));

  function blockAt(tableId: string, slot: { start: number; end: number }) {
    const table = tableMap.get(tableId);
    if (!table) return null;
    return tableBlock({
      table,
      date: date as string,
      slot,
      dayReservations,
      bufferMinutes,
      turnoverMinutes,
      now,
      ownTableIds,
    });
  }

  // Is the table taken at the requested time: by a reservation that holds
  // it (alone or in a combination), or because it is not free right now.
  function isTableOccupied(tableId: string): {
    occupied: boolean;
    reservation: (typeof dayReservations)[number] | null;
    reason: "booked" | "occupied_now" | "reserved_now" | null;
  } {
    const block = blockAt(tableId, requestedSlot);
    if (!block || block.reason === "maintenance") {
      return { occupied: false, reservation: null, reason: null };
    }
    return {
      occupied: true,
      reservation: block.reason === "booked" ? block.reservation : null,
      reason: block.reason,
    };
  }

  // Check warning: next reservation within X minutes after the new slot ends
  function getWarning(tableId: string): (typeof dayReservations)[number] | null {
    if (warningMinutes <= 0) return null;
    const requestedEndNoBuffer = requestedStart + durationMinutes;
    for (const r of dayReservations) {
      // In minutes of the requested date (a reservation of the next morning
      // starts after 24:00, one of the evening before below zero).
      const rStart = timeToMinutes(r.time) + r.dayOffset * MINUTES_PER_DAY;
      if (rStart < requestedEnd) continue; // overlaps or before - not a warning
      if (rStart >= requestedEndNoBuffer + warningMinutes) continue; // too far

      if (r.tableId === tableId || (r.combinedTableIds || []).includes(tableId)) {
        return r;
      }
    }
    return null;
  }

  // Build result for each table
  const tableResults = allTables.map(({ table, areaName }) => {
    const { occupied: isBooked, reservation: conflicting, reason } = isTableOccupied(table.id);
    const warningRes = !isBooked ? getWarning(table.id) : null;

    return {
      id: table.id,
      name: table.name,
      area: areaName || "",
      areaId: table.areaId,
      minCapacity: table.minCapacity,
      maxCapacity: table.maxCapacity,
      status: table.status,
      shape: table.shape,
      isCombinable: table.isCombinable,
      combinableWith: table.combinableWith || [],
      tags: (table.tags as string[] | null) || [],
      isBooked,
      // Why: a reservation holds it, or the table is not free right now.
      blockedReason: reason,
      bookedTime: conflicting ? conflicting.time.slice(0, 5) : null,
      bookedPartySize: conflicting ? conflicting.partySize : null,
      hasWarning: !!warningRes,
      warningTime: warningRes ? warningRes.time.slice(0, 5) : null,
      warningPartySize: warningRes ? warningRes.partySize : null,
      fitsPartySize:
        partySize > 0
          ? table.maxCapacity >= partySize && table.minCapacity <= partySize
          : true,
    };
  });

  // The combinations staff set up (lib/table-combinations.ts); the online
  // booking gives away the same ones.
  const areaOf = new Map(allTables.map(({ table, areaName }) => [table.id, areaName || ""]));
  const usable = allTables.map(({ table }) => table).filter((table) => table.status !== "maintenance");
  const combinations = tableCombinations(usable).map((combination) => {
    const group = combination.tables;
    const bookedTableIds = group.filter((t) => isTableOccupied(t.id).occupied).map((t) => t.id);
    const isBooked = bookedTableIds.length > 0;
    const warnings = isBooked
      ? []
      : group.flatMap((t) => {
          const next = getWarning(t.id);
          return next ? [{ id: t.id, time: next.time.slice(0, 5) }] : [];
        });
    const [firstTags, ...otherTags] = group.map((t) => (t.tags as string[] | null) ?? []);
    return {
      tableIds: group.map((t) => t.id),
      names: group.map((t) => t.name),
      areas: [...new Set(group.map((t) => areaOf.get(t.id) ?? "").filter(Boolean))],
      tags: firstTags.filter((tag) => otherTags.every((tags) => tags.includes(tag))),
      combinedMinCapacity: combination.minCapacity,
      combinedMaxCapacity: combination.maxCapacity,
      fitsPartySize:
        partySize > 0 ? combination.maxCapacity >= partySize && combination.minCapacity <= partySize : true,
      isBooked,
      bookedTableIds,
      hasWarning: warnings.length > 0,
      warningTableIds: warnings.map((w) => w.id),
      warningTime: warnings[0]?.time ?? null,
    };
  });

  // ── Next available time suggestion ─────────────────────────────────
  // If no single table or combo fits and is free, scan forward to find
  // the earliest slot where at least one fitting option opens up.
  const fittingTables = allTables
    .filter(({ table }) => table.status !== "maintenance" && (
      partySize <= 0 || (table.maxCapacity >= partySize && table.minCapacity <= partySize)
    ));

  const fittingCombos = combinations.filter((c) =>
    partySize <= 0 || c.fitsPartySize
  );

  const allBookedNow =
    partySize > 0 &&
    fittingTables.every(({ table }) => isTableOccupied(table.id).occupied) &&
    fittingCombos.every((c) => c.isBooked);

  let nextAvailableTime: string | null = null;

  if (allBookedNow) {
    const slotInterval = restaurant?.slotIntervalMinutes ?? 30;
    const maxMinutes = 24 * 60; // don't scan past midnight

    // Helper: check if a table is free at a given start time
    function isTableFreeAt(tableId: string, startMin: number): boolean {
      const probeSlot = { start: startMin, end: startMin + durationMinutes + bufferMinutes };
      return blockAt(tableId, probeSlot) === null;
    }

    for (
      let probe = requestedStart + slotInterval;
      probe < maxMinutes;
      probe += slotInterval
    ) {
      // Check single tables
      const singleFree = fittingTables.some(({ table }) =>
        isTableFreeAt(table.id, probe)
      );

      if (singleFree) {
        nextAvailableTime = minutesToTime(probe);
        break;
      }

      // Check combos
      const comboFree = fittingCombos.some((c) =>
        c.tableIds.every((id) => isTableFreeAt(id, probe))
      );

      if (comboFree) {
        nextAvailableTime = minutesToTime(probe);
        break;
      }
    }
  }

  return Response.json({
    tables: tableResults,
    combinations,
    warningMinutes,
    durationMinutes,
    bufferMinutes,
    nextAvailableTime,
    startLimit: startLimitAt(
      hoursOfDay(opening, date).shifts,
      requestedStart,
      dayReservations,
      restaurant?.slotIntervalMinutes ?? 30,
    ),
  });
}
