import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tables, areas, tags, tableStatusEnum, reservations, guests } from "@/lib/db/schema";
import { eq, and, ne, inArray, gte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { tableUpdateSchema } from "@/lib/validations";
import { tableNameTakenResponse } from "@/lib/table-name";
import { tableRenameCollides } from "@/lib/table-name-check";
import { recordEvent, change, diff, touched, type Change, type Tx } from "@/lib/events";
import { recordReservationChanged } from "@/lib/events";
import { dispatchWebhook } from "@/lib/webhooks";
import { HOLDING_STATUSES } from "@/lib/table-state";
import { completeSeatedAtTable, seatedAtTable } from "@/lib/table-sync";
import { todayStr } from "@/lib/dates";
import type { CompletedVisit } from "@/lib/table-freed-notice";

const TABLE_NOT_FOUND = "Tisch nicht gefunden";
const tableStatusSchema = z.enum(tableStatusEnum.enumValues);

// Where and how a table sits on the floor plan. A body with nothing but
// these needs `floorplan.edit` instead of `tables.manage`.
const FLOOR_PLAN_FIELDS: ReadonlySet<string> = new Set([
  "posX",
  "posY",
  "rotation",
  "shape",
  "size",
  "floorWidth",
  "floorHeight",
  "seatLayout",
]);

// Audit entry of a configuration change: these fields with their values, the
// rest (ids, JSON, the placement on the plan) only as "changed".
const AUDIT_VALUE_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "minCapacity",
  "maxCapacity",
  "isOnlineBookable",
  "isCombinable",
  "status",
  "sortOrder",
]);

/** The area by name instead of by id. */
async function areaChange(
  restaurantId: string,
  from: string | null,
  to: string | null,
): Promise<Change[]> {
  if (from === to) return [];
  try {
    const rows = await db
      .select({ id: areas.id, name: areas.name })
      .from(areas)
      .where(
        and(
          eq(areas.restaurantId, restaurantId),
          inArray(areas.id, [from, to].filter((v): v is string => !!v)),
        ),
      );
    const name = (v: string | null) => (v ? (rows.find((a) => a.id === v)?.name ?? "Bereich") : null);
    return change("area", name(from), name(to));
  } catch {
    return touched({ area: from }, { area: to }, ["area"]);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize(["tables.set_status", "tables.manage", "floorplan.edit"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(TABLE_NOT_FOUND);
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const bodyKeys = Object.keys(body);
  const statusOnly = bodyKeys.length === 1 && bodyKeys[0] === "status";
  const floorPlanOnly =
    bodyKeys.length > 0 && bodyKeys.every((key) => FLOOR_PLAN_FIELDS.has(key));

  const updates: Record<string, unknown> = {};

  if (statusOnly) {
    // Flipping a table's state is day-to-day floor work.
    const denied = await ctx.require("tables.set_status");
    if (denied) return denied;

    const status = tableStatusSchema.safeParse((body as { status: unknown }).status);
    if (!status.success) {
      return validationError({ status: "Diesen Status gibt es nicht." });
    }
    updates.status = status.data;
  } else {
    // Moving or reshaping a table on the plan is floor-plan work; everything
    // else is configuration.
    const denied = await ctx.require(floorPlanOnly ? "floorplan.edit" : "tables.manage");
    if (denied) return denied;

    const parsed = tableUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return validationError(parsed.error);
    }
    const data = parsed.data;
    if (
      data.minCapacity !== undefined &&
      data.maxCapacity !== undefined &&
      data.maxCapacity < data.minCapacity
    ) {
      return validationError({
      maxCapacity: "Die größte Personenzahl darf nicht unter der kleinsten liegen.",
    });
    }

    // Renaming a table to the name of another one is refused, as in POST.
    if (data.name !== undefined && (await tableRenameCollides(ctx.restaurantId, id, data.name))) {
      return tableNameTakenResponse(data.name);
    }

    // Ids that get stored as references must be the caller's own.
    if (!(await belongsToRestaurant(areas, data.areaId, ctx.restaurantId))) {
      return validationError({ areaId: "Bereich nicht gefunden" });
    }
    if (!(await belongsToRestaurant(tags, data.tags, ctx.restaurantId))) {
      return validationError({ tags: "Tag nicht gefunden" });
    }
    if (!(await belongsToRestaurant(tables, data.combinableWith, ctx.restaurantId))) {
      return validationError({ combinableWith: "Tisch nicht gefunden" });
    }

    for (const [field, value] of Object.entries(data)) {
      if (value !== undefined) updates[field] = value;
    }
    if ("areaId" in data) updates.areaId = data.areaId || null;
  }

  if (Object.keys(updates).length === 0) {
    return apiError("NO_CHANGES");
  }

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(tables)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, ctx.restaurantId)))
    .limit(1);

  // One audit entry per request, written in the transaction of the update.
  // The area names are looked up before it, on a connection of their own.
  const sentFields = Object.keys(updates);
  const areaChanges =
    before && !statusOnly && !floorPlanOnly && sentFields.includes("areaId")
      ? await areaChange(ctx.restaurantId, before.areaId, (updates.areaId as string | null) ?? null)
      : [];
  const recordTableChange = async (updated: typeof tables.$inferSelect, tx: Tx) => {
    const entity = { type: "table", id: updated.id, label: updated.name };
    if (statusOnly) {
      await recordEvent(
        ctx,
        { action: "table.status", entity, changes: diff(before, updated, ["status"]) },
        tx,
      );
    } else if (floorPlanOnly) {
      // Dragging a table: that it moved is recorded, not the coordinates.
      await recordEvent(
        ctx,
        { action: "table.moved", entity, changes: touched(before, updated, sentFields) },
        tx,
      );
    } else {
      await recordEvent(
        ctx,
        {
          action: "table.updated",
          entity,
          changes: [
            ...diff(before, updated, sentFields.filter((f) => AUDIT_VALUE_FIELDS.has(f))),
            ...areaChanges,
            ...touched(
              before,
              updated,
              sentFields.filter((f) => !AUDIT_VALUE_FIELDS.has(f) && f !== "areaId"),
            ),
          ],
        },
        tx,
      );
    }
  };

  // Setting a table free by hand says the party has left: the reservations
  // seated at it are completed with it, so the table and the list cannot
  // disagree (the rule is written down in lib/table-state.ts). Completing a
  // reservation is a status change, which needs its own permission.
  const freesTable = statusOnly && updates.status === "free";
  if (freesTable && !ctx.can("reservations.status")) {
    const seated = await seatedAtTable(db, ctx.restaurantId, id);
    if (seated.length > 0) {
      return apiError("TABLE_OCCUPIED");
    }
  }

  const { updated, completed } = await db.transaction(async (tx) => {
    const done = freesTable ? await completeSeatedAtTable(tx, ctx.restaurantId, id) : [];
    for (const pair of done) await recordReservationChanged(ctx, pair, tx);
    const [row] = await tx
      .update(tables)
      .set(updates)
      .where(and(eq(tables.id, id), eq(tables.restaurantId, ctx.restaurantId)))
      .returning();
    if (row) await recordTableChange(row, tx);
    return { updated: row, completed: done };
  });

  if (!updated) return notFound(TABLE_NOT_FOUND);

  for (const { after } of completed) {
    dispatchWebhook({
      restaurantId: ctx.restaurantId,
      event: "reservation.updated",
      data: { reservation: after },
    });
    dispatchWebhook({
      restaurantId: ctx.restaurantId,
      event: "reservation.completed",
      data: { reservation: after },
    });
  }

  // Sync bidirectional combinableWith when it changes
  if (updates.combinableWith !== undefined) {
    const newIds = (updates.combinableWith as string[] | null) ?? [];

    // Fetch all sibling tables for this restaurant
    const siblings = await db
      .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
      .from(tables)
      .where(and(eq(tables.restaurantId, ctx.restaurantId), ne(tables.id, id)));

    for (const sibling of siblings) {
      const siblingCombines = (sibling.combinableWith as string[]) ?? [];
      const shouldLink = newIds.includes(sibling.id);
      const isLinked = siblingCombines.includes(id);

      if (shouldLink && !isLinked) {
        // Add this table to sibling's combinableWith
        await db
          .update(tables)
          .set({ combinableWith: [...siblingCombines, id] })
          .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
      } else if (!shouldLink && isLinked) {
        // Remove this table from sibling's combinableWith and clean up combiSeatsLost
        const siblingSeatsLost = (sibling.combiSeatsLost as Record<string, number>) ?? {};
        const cleanedSeatsLost = { ...siblingSeatsLost };
        delete cleanedSeatsLost[id];
        await db
          .update(tables)
          .set({
            combinableWith: siblingCombines.filter((x) => x !== id),
            combiSeatsLost: cleanedSeatsLost,
          })
          .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
      }
    }
  }

  if (statusOnly) {
    // Which visits setting the table free closed, so every screen can say it
    // (the tables list has no reservations of its own to look at).
    const guestIds = [...new Set(completed.map((c) => c.after.guestId).filter((v): v is string => !!v))];
    const names =
      guestIds.length > 0
        ? await db
            .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName })
            .from(guests)
            .where(and(eq(guests.restaurantId, ctx.restaurantId), inArray(guests.id, guestIds)))
        : [];
    const completedVisits: CompletedVisit[] = completed.map(({ after }) => {
      const guest = names.find((g) => g.id === after.guestId);
      return {
        id: after.id,
        guestName: [guest?.firstName, guest?.lastName].filter(Boolean).join(" "),
        time: after.time.slice(0, 5),
        partySize: after.partySize,
      };
    });
    return Response.json({ ...updated, completedVisits });
  }

  return Response.json(updated);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(TABLE_NOT_FOUND);

  // Reservations from today on that still hold this table would be left
  // without one. The caller is told which, and has to say `?force=1` to
  // delete anyway.
  const today = todayStr();
  const affected = await db
    .select({
      id: reservations.id,
      date: reservations.date,
      time: reservations.time,
      partySize: reservations.partySize,
      status: reservations.status,
      tableId: reservations.tableId,
      combinedTableIds: reservations.combinedTableIds,
      firstName: guests.firstName,
      lastName: guests.lastName,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .where(
      and(
        eq(reservations.restaurantId, ctx.restaurantId),
        gte(reservations.date, today),
        inArray(reservations.status, [...HOLDING_STATUSES]),
        or(
          eq(reservations.tableId, id),
          sql`${reservations.combinedTableIds} @> ${JSON.stringify([id])}::jsonb`,
        ),
      ),
    )
    .orderBy(reservations.date, reservations.time);

  const force = ["1", "true"].includes(request.nextUrl.searchParams.get("force") ?? "");
  if (affected.length > 0 && !force) {
    const first = affected[0];
    const [, month, day] = first.date.split("-");
    const who = [first.firstName, first.lastName].filter(Boolean).join(" ");
    return Response.json(
      {
        error:
          affected.length === 1
            ? `An diesem Tisch gibt es noch eine Reservierung (${day}.${month}. um ${first.time.slice(0, 5)} Uhr${who ? `, ${who}` : ""}). Sie hätte danach keinen Tisch mehr.`
            : `An diesem Tisch gibt es noch ${affected.length} Reservierungen (die nächste am ${day}.${month}. um ${first.time.slice(0, 5)} Uhr${who ? `, ${who}` : ""}). Sie hätten danach keinen Tisch mehr.`,
        code: "TABLE_HAS_RESERVATIONS",
        reservations: affected.map((r) => ({
          id: r.id,
          date: r.date,
          time: r.time.slice(0, 5),
          partySize: r.partySize,
          status: r.status,
          guestName: [r.firstName, r.lastName].filter(Boolean).join(" "),
        })),
      },
      { status: 409 },
    );
  }

  const [deleted] = await db
    .delete(tables)
    .where(and(eq(tables.id, id), eq(tables.restaurantId, ctx.restaurantId)))
    .returning();

  if (!deleted) return notFound(TABLE_NOT_FOUND);

  // The foreign key clears `table_id`; a combination that contained the
  // table is dissolved, or it would keep blocking the partner tables.
  for (const r of affected) {
    const combined = (r.combinedTableIds as string[] | null) ?? [];
    if (combined.includes(id)) {
      await db
        .update(reservations)
        .set({
          combinedTableIds: [],
          ...(r.tableId && r.tableId !== id ? {} : { tableId: null }),
          updatedAt: new Date(),
        })
        .where(and(eq(reservations.id, r.id), eq(reservations.restaurantId, ctx.restaurantId)));
    }
  }

  await recordEvent(ctx, {
    action: "table.deleted",
    entity: { type: "table", id: deleted.id, label: deleted.name },
  });

  // Remove deleted table from all other tables' combinableWith and combiSeatsLost
  const siblings = await db
    .select({ id: tables.id, combinableWith: tables.combinableWith, combiSeatsLost: tables.combiSeatsLost })
    .from(tables)
    .where(eq(tables.restaurantId, ctx.restaurantId));

  for (const sibling of siblings) {
    const siblingCombines = (sibling.combinableWith as string[]) ?? [];
    if (siblingCombines.includes(id)) {
      const siblingSeatsLost = (sibling.combiSeatsLost as Record<string, number>) ?? {};
      const cleanedSeatsLost = { ...siblingSeatsLost };
      delete cleanedSeatsLost[id];
      await db
        .update(tables)
        .set({
          combinableWith: siblingCombines.filter((x) => x !== id),
          combiSeatsLost: cleanedSeatsLost,
        })
        .where(and(eq(tables.id, sibling.id), eq(tables.restaurantId, ctx.restaurantId)));
    }
  }

  return Response.json({ success: true });
}
