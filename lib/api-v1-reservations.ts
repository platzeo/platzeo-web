/**
 * Reservations of the public API: reading, creating, changing, cancelling.
 *
 * Nothing here decides what a reservation may be. Creating runs the reserve
 * route of the booking page (hours, limits, tables, mails, quota), changing
 * and cancelling go through changeReservation() like the admin and the staff
 * app. This file translates between those and the shapes of
 * lib/api-v1-schemas.ts.
 */
import { NextRequest } from "next/server";
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { POST as reserve } from "@/app/api/booking/[slug]/reserve/route";
import {
  adjacentDates,
  bookingLock,
  datesInReach,
  eventBlocksForDate,
  filterOnlineTables,
  findFreeTable,
  findFreeTables,
  freeOnlineSeats,
  isRequestMode,
  onlineTableOptions,
  relativeToDate,
  timeToMinutes,
  type TableBlockedCheck,
} from "@/lib/availability";
import { v1Error, v1Json } from "@/lib/api-v1";
import { runAsApiCaller, type OnBooked } from "@/lib/api-v1-caller";
import type { V1ChangeReservation, V1CreateReservation, V1Reservation } from "@/lib/api-v1-schemas";
import { bookingErrorMessage, type BookingErrorCode, type BookingErrorParams } from "@/lib/booking-errors";
import { addDaysStr, todayStr, zonedMidnight } from "@/lib/dates";
import { db } from "@/lib/db";
import { areas, bookingVerifications, events, guests, reservations, restaurants, tables } from "@/lib/db/schema";
import { recordEvent, type Tx } from "@/lib/events";
import { queueMailForChange, type GuestNotified } from "@/lib/events/mail/guest-queue";
import type { ApiContext } from "@/lib/permissions/authorize";
import {
  changeReservation,
  type Reservation,
  type ReservationChange,
  type ReservationPatch,
} from "@/lib/reservation-change";
import { paymentsConfigured } from "@/lib/payments/config";
import { paymentBriefs } from "@/lib/payments/summary";
import type { PaymentBrief } from "@/lib/payments/words";
import { statusMoments } from "@/lib/reservation-moments";
import { reservationStatusLabel, type ReservationStatusName } from "@/lib/reservation-status";
import { HOLDING_STATUSES, holdsTable, notFreeRightNow, reservationTableIds, rightNow } from "@/lib/table-state";
import { guestPayload, reservationPayload, withoutGuestDetails } from "@/lib/webhook-payloads";
import { dispatchReservationChange } from "@/lib/webhooks";

type Guest = typeof guests.$inferSelect;

export const v1ReservationNotFound = () => v1Error(404, "NOT_FOUND", "Reservierung nicht gefunden");

// ── Reading ───────────────────────────────────────────────────────

/** Contact data and what the guest wrote only with the right to look guests up. */
function shown(
  ctx: ApiContext,
  row: Reservation,
  guest: Guest | null,
  tableNames: ReadonlyMap<string, string>,
  payments: ReadonlyMap<string, PaymentBrief>,
): V1Reservation {
  const full = { reservation: reservationPayload(row, tableNames), guest: guestPayload(guest) };
  const seen = ctx.can("api.guests.read") ? full : withoutGuestDetails(full);
  const offeredUntil = row.status === "pending" ? (row.offeredUntil?.toISOString() ?? null) : null;
  const p = payments.get(row.id);
  const payment = p ? { kind: p.kind === "card" ? ("card" as const) : ("deposit" as const), state: p.state, amount: p.amount, paid: p.paid, refunded: p.refunded, freeUntil: p.freeUntil } : null;
  return { ...seen.reservation, status: row.status, offeredUntil, ...(paymentsConfigured() ? { payment } : {}), guest: seen.guest };
}

async function namesOfTables(restaurantId: string, rows: Reservation[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => reservationTableIds(row)))];
  if (ids.length === 0) return new Map();
  const found = await db
    .select({ id: tables.id, name: tables.name })
    .from(tables)
    .where(and(eq(tables.restaurantId, restaurantId), inArray(tables.id, ids)));
  return new Map(found.map((t) => [t.id, t.name]));
}

export async function loadV1Reservation(ctx: ApiContext, id: string): Promise<V1Reservation | null> {
  const [row] = await db
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .where(and(eq(reservations.id, id), eq(reservations.restaurantId, ctx.restaurantId)))
    .limit(1);
  if (!row) return null;
  const [names, payments] = await Promise.all([namesOfTables(ctx.restaurantId, [row.reservation]), paymentBriefs([id])]);
  return shown(ctx, row.reservation, row.guest, names, payments);
}

export type V1ReservationFilter = {
  from: string | null;
  to: string | null;
  statuses: ReservationStatusName[];
  updatedSince: Date | null;
  limit: number;
  cursor: V1Cursor | null;
};

/** Where a page ended: by the visit, or by the last change (with microseconds). */
export type V1Cursor = { by: "visit" | "change"; at: string; id: string };

const VISIT_AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const CHANGE_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const encodeCursor = (c: V1Cursor) => Buffer.from(`${c.by}|${c.at}|${c.id}`, "utf8").toString("base64url");

export function decodeV1Cursor(raw: string): V1Cursor | null {
  if (raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const [by, at, id, ...rest] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (rest.length > 0 || !at || !UUID.test(id ?? "")) return null;
  if (by === "visit" && VISIT_AT.test(at) && !Number.isNaN(Date.parse(`${at.replace(" ", "T")}Z`))) return { by, at, id };
  if (by === "change" && CHANGE_AT.test(at) && !Number.isNaN(Date.parse(at))) return { by, at, id };
  return null;
}

export async function listV1Reservations(
  ctx: ApiContext,
  filter: V1ReservationFilter,
): Promise<{ reservations: V1Reservation[]; nextCursor: string | null }> {
  const by = filter.updatedSince ? "change" : "visit";
  const visitAt = sql<string>`to_char(${reservations.date} + ${reservations.time}, 'YYYY-MM-DD HH24:MI:SS')`;
  const changeAt = sql<string>`to_char(${reservations.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const from = filter.from ?? (filter.to || filter.updatedSince ? null : todayStr());

  const where: (SQL | undefined)[] = [
    eq(reservations.restaurantId, ctx.restaurantId),
    from ? gte(reservations.date, from) : undefined,
    filter.to ? lte(reservations.date, filter.to) : undefined,
    filter.statuses.length > 0 ? inArray(reservations.status, filter.statuses) : undefined,
    filter.updatedSince ? gte(reservations.updatedAt, filter.updatedSince) : undefined,
  ];
  if (filter.cursor) {
    const { at, id } = filter.cursor;
    where.push(
      by === "visit"
        ? sql`(${reservations.date} + ${reservations.time}, ${reservations.id}) > (${at}::timestamp, ${id}::uuid)`
        : sql`(${reservations.updatedAt}, ${reservations.id}) > (${at}::timestamptz, ${id}::uuid)`,
    );
  }

  const rows = await db
    .select({ reservation: reservations, guest: guests, at: by === "visit" ? visitAt : changeAt })
    .from(reservations)
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .where(and(...where))
    .orderBy(
      ...(by === "visit"
        ? [asc(reservations.date), asc(reservations.time), asc(reservations.id)]
        : [asc(reservations.updatedAt), asc(reservations.id)]),
    )
    // One more than asked for tells whether there is a next page.
    .limit(filter.limit + 1);

  const page = rows.slice(0, filter.limit);
  const last = page[page.length - 1];
  const [names, payments] = await Promise.all([
    namesOfTables(ctx.restaurantId, page.map((r) => r.reservation)),
    paymentBriefs(page.map((r) => r.reservation.id)),
  ]);
  return {
    reservations: page.map((r) => shown(ctx, r.reservation, r.guest, names, payments)),
    nextCursor: rows.length > filter.limit && last ? encodeCursor({ by, at: last.at, id: last.reservation.id }) : null,
  };
}

// ── Creating ──────────────────────────────────────────────────────

/** The answer to a create, also to one that is sent again. */
export async function createdAnswer(ctx: ApiContext, id: string, replayed: boolean): Promise<Response> {
  const [reservation, open] = await Promise.all([
    loadV1Reservation(ctx, id),
    db
      .select({ id: bookingVerifications.id })
      .from(bookingVerifications)
      .where(and(eq(bookingVerifications.reservationId, id), isNull(bookingVerifications.verifiedAt)))
      .limit(1),
  ]);
  if (!reservation) return v1ReservationNotFound();
  const answer = v1Json(
    { ...reservation, verificationRequired: reservation.status === "pending" && open.length > 0 },
    { status: 201 },
  );
  if (replayed) answer.headers.set("Idempotency-Replayed", "true");
  return answer;
}

/** Fields of the reserve route by their names in the API. */
const GUEST_FIELDS: Record<string, string> = {
  firstName: "guest.firstName",
  lastName: "guest.lastName",
  email: "guest.email",
  phone: "guest.phone",
};

/**
 * Books like the booking page. `created: null` comes with the refusal to
 * send: the route's code, its sentence in German and the facts that go with
 * it (`max`, `hours`, …).
 */
export async function createV1Reservation(
  ctx: ApiContext,
  input: V1CreateReservation,
  /** Runs in the transaction of the booking. A throw undoes it. */
  onBooked?: OnBooked,
): Promise<{ created: { id: string } } | { created: null; refusal: Response }> {
  const { guest, ...visit } = input;
  const { slug } = ctx.restaurant;
  const request = new NextRequest(new URL(`/api/booking/${slug}/reserve`, "http://api.internal"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...visit, ...guest }),
  });
  const res = await runAsApiCaller({ ctx, onBooked }, () => reserve(request, { params: Promise.resolve({ slug }) }));
  const body = (await res.json()) as Record<string, unknown>;
  if (res.status === 201) return { created: { id: String(body.id) } };

  const { error, code, params, errors, ...more } = body;
  const facts = (params ?? {}) as BookingErrorParams;
  const fields = Object.entries((errors ?? {}) as Record<string, string>).map(([key, text]) => [GUEST_FIELDS[key] ?? key, text]);
  const retryAfter = res.headers.get("Retry-After");
  const refusal = v1Error(
    res.status,
    String(code ?? "INTERNAL_ERROR"),
    // The route answers in the language of the booking; the API in German.
    code ? bookingErrorMessage(code as BookingErrorCode, "de", facts) : String(error),
    { ...more, ...facts, ...(fields.length > 0 ? { errors: Object.fromEntries(fields) } : {}) },
  );
  if (retryAfter) refusal.headers.set("Retry-After", retryAfter);
  return { created: null, refusal };
}

// ── Changing ──────────────────────────────────────────────────────

type Place = Pick<Reservation, "tableId" | "combinedTableIds">;

const FIRM: readonly string[] = ["confirmed", "seated"];

/**
 * Where the visit sits after a change through the API: `undefined` when its
 * tables stay as they are, other tables, or null when it cannot be had.
 *
 * Nobody looks at a floor plan here, so a visit that is confirmed, moved or
 * enlarged needs a table by the rules of the booking page: tables that are
 * bookable online, single or joined, around events. The one it has is kept
 * when it is free then and has the seats. A request above the restaurant's
 * limit may wait without a table, as on the booking page, but not be
 * confirmed without one. A party that sits is not moved.
 *
 * Called inside the transaction of the change; the day locks make the answer
 * hold until the end.
 */
async function placeFor(tx: Tx, before: Reservation, next: Reservation): Promise<Place | null | undefined> {
  if (!holdsTable(next.status)) return undefined;
  const slotChanged =
    next.date !== before.date ||
    next.time.slice(0, 5) !== before.time.slice(0, 5) ||
    next.durationMinutes !== before.durationMinutes;
  const becomesFirm = FIRM.includes(next.status) && !FIRM.includes(before.status);
  if (!slotChanged && !becomesFirm && next.partySize === before.partySize) return undefined;

  const { restaurantId, date } = next;
  for (const day of adjacentDates(date)) await tx.execute(bookingLock(restaurantId, day));
  const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  const allTables = await tx.select().from(tables).where(eq(tables.restaurantId, restaurantId));
  const allAreas = await tx.select().from(areas).where(eq(areas.restaurantId, restaurantId));
  const others = relativeToDate(
    await tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          inArray(reservations.date, datesInReach(date)),
          inArray(reservations.status, [...HOLDING_STATUSES]),
          ne(reservations.id, next.id),
        ),
      ),
    date,
  );
  const blocks = eventBlocksForDate(
    await tx
      .select({
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        blockWholeHouse: events.blockWholeHouse,
        blockedTableIds: events.blockedTableIds,
      })
      .from(events)
      .where(
        and(
          eq(events.restaurantId, restaurantId),
          eq(events.blockEnabled, true),
          lte(events.startsAt, zonedMidnight(addDaysStr(date, 2))),
          gte(events.endsAt, zonedMidnight(date)),
        ),
      ),
    date,
  );
  const { bufferMinutes } = restaurant;
  const start = timeToMinutes(next.time);
  const slot = { start, end: start + next.durationMinutes + bufferMinutes };
  const now = rightNow();
  const notNow: TableBlockedCheck = (table) =>
    notFreeRightNow({ table, date, slot, bufferMinutes, turnoverMinutes: restaurant.defaultTurnoverMinutes, now });

  const own = allTables.filter((t) => reservationTableIds(before).includes(t.id));
  const enough = next.partySize <= before.partySize || own.reduce((sum, t) => sum + t.maxCapacity, 0) >= next.partySize;
  if (own.length > 0 && enough) {
    if (!slotChanged && holdsTable(before.status)) return undefined;
    const sits = before.status === "seated" ? undefined : notNow;
    if (own.every((t) => findFreeTable([t], slot, others, blocks, bufferMinutes, null, sits))) return undefined;
  }
  if (before.status === "seated") return null;

  const free = findFreeTables(onlineTableOptions(allTables, allAreas)(next.partySize), slot, others, blocks, bufferMinutes, notNow);
  if (free) return { tableId: free[0].id, combinedTableIds: free.length > 1 ? free.map((t) => t.id) : [] };
  const waits =
    next.status === "pending" &&
    isRequestMode(restaurant, next.partySize) &&
    freeOnlineSeats(filterOnlineTables(allTables, allAreas), slot, others, blocks, bufferMinutes, notNow) >= next.partySize;
  return waits ? { tableId: null, combinedTableIds: [] } : null;
}

/** Undoes the change: there is no table for it. */
class NoFreeTable extends Error {}

/** Changes a reservation and answers with it, or with the refusal. */
export async function changeV1Reservation(
  ctx: ApiContext,
  id: string,
  input: Omit<V1ChangeReservation, "status"> & { status?: V1ChangeReservation["status"] | "cancelled"; keepPayment?: boolean },
): Promise<Response> {
  const { restaurantId } = ctx;
  const { status, revision, notifyGuest, keepPayment, ...fields } = input;
  let guestNotified: GuestNotified | null = null;

  let result: ReservationChange;
  try {
    // Refused in `also`, after the checks of the revision and the status:
    // those say more than "no table".
    let place: Place | null | undefined;
    result = await changeReservation({
      restaurantId,
      id,
      by: ctx,
      revision,
      keepPayment,
      patch: async (current, tx) => {
        const next: ReservationPatch = { ...fields };
        if (status !== undefined) Object.assign(next, { status }, statusMoments(current, status));
        place = await placeFor(tx, current, { ...current, ...next });
        return place ? { ...next, ...place } : next;
      },
      also: async (tx, { before, after, requestEnding }) => {
        if (place === null) throw new NoFreeTable();
        if (notifyGuest !== false) guestNotified = await queueMailForChange(tx, { before, after, ending: requestEnding });
      },
    });
  } catch (err) {
    if (!(err instanceof NoFreeTable)) throw err;
    result = { ok: false, reason: "table_taken", message: "" };
  }

  if (!result.ok) {
    switch (result.reason) {
      case "stale":
        return v1Error(409, "RESERVATION_CHANGED", "Diese Reservierung wurde inzwischen geändert. Bitte prüfen Sie den neuen Stand.", {
          changed: result.changed,
          reservation: await loadV1Reservation(ctx, id),
        });
      case "status":
        return v1Error(
          409,
          "INVALID_STATUS_CHANGE",
          `Der Status kann nicht von „${reservationStatusLabel(result.current.status)}“ auf „${reservationStatusLabel(result.next)}“ geändert werden.`,
          { from: result.current.status, to: result.next },
        );
      case "offered":
        return v1Error(409, "OFFER_WAITS_FOR_GUEST", "Dieser Tisch ist einem Gast von der Warteliste angeboten und wartet auf dessen Antwort. Das Angebot lässt sich nur stornieren.");
      case "table_taken":
        return v1Error(409, "NO_FREE_TABLE", "Für diese Zeit und Personenzahl ist kein Tisch frei.");
      case "invalid_table":
      case "not_found":
      case "not_applicable":
        return v1ReservationNotFound();
      default:
        return v1Error(409, "RESERVATION_LOCKED", "Diese Reservierung lässt sich gerade nicht ändern.");
    }
  }

  if (result.tablesChanged) {
    // The tables changed with it: the floor plan of every open client follows.
    await recordEvent(ctx, { action: "table.status", audit: false });
  }
  if (result.changed) dispatchReservationChange(result.before, result.after);
  return v1Json({ ...(await loadV1Reservation(ctx, id)), guestNotified });
}
