/**
 * The one way a reservation changes.
 *
 * The admin, the staff app, the MCP tools, the floor plan, the guest's
 * manage link, the e-mail confirmation, the cron and the archive all come
 * through `changeReservation`. In one transaction it
 *
 *  1. takes the locks the change needs,
 *  2. reads the row again and keeps it locked until the end,
 *  3. asks the caller for the change to that row (`patch`),
 *  4. checks the state this leads to: whether the caller saw what somebody
 *     else changed meanwhile, whether the status may follow, whether the
 *     tables are free,
 *  5. writes it, with everything that follows from it: the unit of the
 *     plan, the no-show count, the status of the tables, the reminder and
 *     the entry in the activity log.
 *
 * Nothing is ever decided on a row that was read before the locks. The
 * revision counts by itself (trigger of migration 0074).
 *
 * The locks, always in this order:
 *  - the day of the slot and its two neighbours (`bookingLock`), in the
 *    order of the calendar, as every route that creates a reservation. Only
 *    when tables are claimed: letting go of one cannot collide.
 *  - the floor (`floorLock`), when a seated party is involved. Who sits
 *    where is one question for all days: a party of yesterday may still be
 *    at the table.
 *  - the guest, when their no-show count changes: creating a reservation and
 *    deleting a guest lock the guest before the reservations too.
 *  - the reservation itself, then its payment (lib/payments), then the
 *    plan's counter and the tables.
 */
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookingVerifications, guests, reservations, restaurants, tables } from "@/lib/db/schema";
import { adjacentDates, bookingLock, datesInReach, relativeToDate, stayInterval, timeToMinutes } from "@/lib/availability";
import { releaseReservationQuota, restoreReservationQuota } from "@/lib/billing/quota";
import { recordEvent, recordReservationChanged, type EventBy, type Tx } from "@/lib/events";
import { reservationLabel } from "@/lib/events/reservations";
import { settleChangeRequest } from "@/lib/guest-change/settle";
import { invitationFor, invite } from "@/lib/payments/after-yes";
import { wasInvited } from "@/lib/payments/store";
import { paymentFollows } from "@/lib/payments/follow";
import { cancelledRequestEnding, type CancelledRequestEnding } from "@/lib/reservation-declined";
import { statusMoments } from "@/lib/reservation-moments";
import { changedSince, isStale, type ReservationField } from "@/lib/reservation-revision";
import { canChangeStatus } from "@/lib/reservation-status";
import { blockingParty, notFreeToSit, seatedParties, seatedPartyMessage, type SeatedParty } from "@/lib/seated-party";
import { HOLDING_STATUSES, holdsTable, reservationTableIds, rightNow, tableBlock, tableBlockMessage } from "@/lib/table-state";
import { seatedAtTable, syncTablesForReservation } from "@/lib/table-sync";
import { offerFollows } from "@/lib/waitlist/follow";

export type Reservation = typeof reservations.$inferSelect;

/** What a caller may change. Everything else follows from it. */
export type ReservationPatch = Partial<
  Pick<
    Reservation,
    | "status"
    | "date"
    | "time"
    | "partySize"
    | "durationMinutes"
    | "tableId"
    | "combinedTableIds"
    | "notes"
    | "occasion"
    | "phone"
    | "seatedAt"
    | "completedAt"
    | "declinedAt"
    | "waitingFor"
  >
>;

export type ReservationChangeInput = {
  restaurantId: string;
  id: string;
  /** Who changes it, for the activity log. */
  by: EventBy;
  /**
   * The change to the row as it is now, or null when it does not apply to
   * it any more. Called again on the locked row, so it only computes.
   */
  patch: (current: Reservation, tx: Tx) => ReservationPatch | null | Promise<ReservationPatch | null>;
  /** The revision the person saw. Without one only the fresh row decides. */
  revision?: number;
  /** A reservation this caller may not see is answered like a missing one. */
  visible?: (current: Reservation) => boolean;
  /** Details of the entry in the activity log; false: the caller writes its own in `also`. */
  record?: false | { expired?: boolean | "payment" | "invited"; silent?: boolean; guest?: { id?: string; firstName?: string | null; lastName?: string | null } | null };
  /** More work in the same transaction, after the change. A throw undoes it all. */
  also?: (
    tx: Tx,
    /** `requestEnding`: `before` was cancelled as a request, and how. */
    change: { before: Reservation; after: Reservation; requestEnding: CancelledRequestEnding | null },
  ) => Promise<void>;
  /** Part of a change to a whole series: the date is no exception because of it. */
  ofSeries?: boolean;
  /** The offer to somebody on the waitlist is accepted with this change (lib/waitlist). */
  answersOffer?: boolean;
  /**
   * The payment itself is settled or ended with this change (lib/payments).
   * Anybody else can only cancel a reservation that waits for its payment.
   */
  settlesPayment?: boolean;
  /** The restaurant says yes to a change the guest asked for: a card or a deposit may be due with it (lib/payments/after-yes.ts). */
  guestAsked?: boolean;
  /** Cancelled by the restaurant after the deadline: keep the deposit or the right to a fee. */
  keepPayment?: boolean;
  /** No no-show after all, or cancelled: give back the fee that was collected. Left out, it stays. */
  refundFee?: boolean;
  now?: Date;
};

export type ReservationChange =
  | {
      ok: true;
      before: Reservation;
      after: Reservation;
      /** false: the reservation already was as asked, nothing was written. */
      changed: boolean;
      /** The status of a table changed with it: the floor plan follows. */
      tablesChanged: boolean;
      /** `before` was cancelled as a request, and how. */
      requestEnding: CancelledRequestEnding | null;
    }
  | { ok: false; reason: "not_found" }
  /** `patch` had nothing to do on this row. */
  | { ok: false; reason: "not_applicable"; current: Reservation }
  /** Offered to somebody on the waitlist: the guest answers, others can only cancel or change the table. */
  | { ok: false; reason: "offered"; current: Reservation }
  /** The guest is paying right now: it can be cancelled, nothing else. */
  | { ok: false; reason: "awaits_payment"; current: Reservation }
  /** Somebody else changed the same thing after `revision`. */
  | { ok: false; reason: "stale"; current: Reservation; changed: ReservationField[] }
  | {
      ok: false;
      reason: "status";
      current: Reservation;
      next: Reservation["status"];
      requestEnding: CancelledRequestEnding | null;
    }
  /** A table that is not one of the restaurant's. */
  | { ok: false; reason: "invalid_table" }
  | { ok: false; reason: "table_taken"; message: string };

/** Who sits where right now, one at a time per restaurant. See above for the order. */
export const floorLock = (restaurantId: string) => bookingLock(restaurantId, "floor");

export const isDeadlock = (err: unknown): boolean => {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "40P01") return true;
  }
  return false;
};

/** Changes a reservation in a transaction of its own. */
export async function changeReservation(input: ReservationChangeInput): Promise<ReservationChange> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction((tx) => changeReservationIn(tx, input));
    } catch (err) {
      // The reservation was moved to another day between the two reads and
      // the locks of the new day came too late to be in order.
      if (attempt >= 3 || !isDeadlock(err)) throw err;
    }
  }
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** The row after `patch`, with times as the column returns them. */
function applied(current: Reservation, patch: ReservationPatch): Reservation {
  const next = { ...current, ...patch };
  if (patch.time !== undefined) next.time = patch.time.length === 5 ? `${patch.time}:00` : patch.time;
  // As the trigger of migration 0079 does it.
  next.waitingFor = next.status === "pending" ? (next.waitingFor ?? "request") : null;
  return next;
}

/** The tables `next` needs and `before` does not already hold for that slot. */
function claimsTables(before: Reservation, next: Reservation): boolean {
  const ids = reservationTableIds(next);
  if (!holdsTable(next.status) || ids.length === 0) return false;
  const held = reservationTableIds(before);
  return (
    // Back from a status that held nothing (cancelled, no-show, completed):
    // the slot may have been given to somebody else in the meantime.
    !holdsTable(before.status) ||
    next.date !== before.date ||
    next.time !== before.time ||
    next.durationMinutes !== before.durationMinutes ||
    ids.some((id) => !held.includes(id))
  );
}

/**
 * Seating a party, and moving one that sits already: it takes the tables
 * now, whatever the time of its reservation.
 */
function takesTablesNow(before: Reservation, next: Reservation): boolean {
  if (next.status !== "seated") return false;
  const held = reservationTableIds(before);
  return before.status !== "seated" || reservationTableIds(next).some((id) => !held.includes(id));
}

/** Becomes a no-show, or is none any more. */
const countsNoShow = (before: Reservation, next: Reservation) =>
  (before.status === "no_show") !== (next.status === "no_show");

async function takeLocks(tx: Tx, before: Reservation, next: Reservation, held: Set<string>): Promise<void> {
  const { restaurantId } = before;
  if (claimsTables(before, next) || takesTablesNow(before, next)) {
    for (const day of adjacentDates(next.date)) {
      if (held.has(day)) continue;
      await tx.execute(bookingLock(restaurantId, day));
      held.add(day);
    }
  }
  if ((before.status === "seated" || next.status === "seated") && !held.has("floor")) {
    await tx.execute(floorLock(restaurantId));
    held.add("floor");
  }
  if (countsNoShow(before, next) && !held.has("guest")) {
    await tx.select({ id: guests.id }).from(guests).where(eq(guests.id, before.guestId)).for("no key update");
    held.add("guest");
  }
}

function touchedFields(before: Reservation, next: Reservation): ReservationField[] {
  const touched: ReservationField[] = [];
  for (const field of ["date", "time", "durationMinutes", "partySize", "status"] as const) {
    if (before[field] !== next[field]) touched.push(field);
  }
  for (const field of ["notes", "occasion", "phone"] as const) {
    if ((before[field] ?? "") !== (next[field] ?? "")) touched.push(field);
  }
  if (!sameIds(reservationTableIds(before), reservationTableIds(next)) || before.tableId !== next.tableId) {
    touched.push("tables");
  }
  return touched;
}

/** Why the tables of `next` cannot be had, or null. Reads under the locks of `takeLocks`. */
async function tablesTaken(
  tx: Tx,
  before: Reservation,
  next: Reservation,
  tableById: Map<string, { id: string; name: string; status: string }>,
): Promise<string | null> {
  const { restaurantId, id } = before;
  const held = reservationTableIds(before);
  const wanted = reservationTableIds(next);
  // Seated parties of any date, read once when a check needs them.
  let parties: SeatedParty[] | null = null;

  if (takesTablesNow(before, next) && wanted.length > 0) {
    parties = await seatedParties(tx, restaurantId, id);
    const message = notFreeToSit(wanted, parties, tableById, held);
    if (message) return message;
  }

  if (claimsTables(before, next)) {
    const [restaurant] = await tx
      .select({ bufferMinutes: restaurants.bufferMinutes, defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    const bufferMinutes = restaurant?.bufferMinutes ?? 15;
    // Reservations that hold a table (lib/table-state.ts), also those of the
    // days around.
    const dayReservations = relativeToDate(
      await tx
        .select({
          id: reservations.id,
          date: reservations.date,
          tableId: reservations.tableId,
          combinedTableIds: reservations.combinedTableIds,
          time: reservations.time,
          durationMinutes: reservations.durationMinutes,
        })
        .from(reservations)
        .where(
          and(
            eq(reservations.restaurantId, restaurantId),
            inArray(reservations.date, datesInReach(next.date)),
            ne(reservations.id, id),
            inArray(reservations.status, [...HOLDING_STATUSES]),
          ),
        ),
      next.date,
    );
    const slot = stayInterval(next.date, timeToMinutes(next.time), next.durationMinutes + bufferMinutes);
    for (const tableId of wanted) {
      const table = tableById.get(tableId);
      if (!table) continue;
      const block = tableBlock({
        table,
        date: next.date,
        slot,
        dayReservations,
        bufferMinutes,
        turnoverMinutes: restaurant?.defaultTurnoverMinutes || 90,
        now: rightNow(),
        // A party that is seated already is the reason its own tables are
        // not free right now.
        ownTableIds: before.status === "seated" ? held : [],
      });
      if (!block) continue;
      // A party moved onto a table where somebody sits is told who sits
      // there, not that the time is taken (S2CK-05).
      parties ??= await seatedParties(tx, restaurantId, id);
      const party = blockingParty(block, parties, table.id);
      return party ? seatedPartyMessage(party, table.name) : tableBlockMessage(block, table.name);
    }
  }
  return null;
}

/**
 * The same inside a transaction of the caller, for work that changes more
 * than one reservation. A caller that ends or empties reservations of
 * seated parties takes `floorLock` first; one that cancels several locks
 * their rows first, ordered by id.
 */
export async function changeReservationIn(tx: Tx, input: ReservationChangeInput): Promise<ReservationChange> {
  const { restaurantId, id } = input;
  const row = () =>
    tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.id, id), eq(reservations.restaurantId, restaurantId)))
      .limit(1);

  // Which locks? Says the row as it is now, before it is locked itself. None
  // when the change does not apply: a caller may hold rows already.
  const [seen] = await row();
  if (!seen) return { ok: false, reason: "not_found" };
  const held = new Set<string>();
  const planned = await input.patch(seen, tx);
  if (planned) await takeLocks(tx, seen, applied(seen, planned), held);

  const [before] = await row().for("update");
  if (!before || (input.visible && !input.visible(before))) return { ok: false, reason: "not_found" };
  let patch = await input.patch(before, tx);
  if (!patch) return { ok: false, reason: "not_applicable", current: before };
  let next = applied(before, patch);
  const touched = touchedFields(before, next);

  if (input.revision !== undefined && isStale(before, input.revision, touched, next.status)) {
    return { ok: false, reason: "stale", current: before, changed: changedSince(before, input.revision) };
  }

  // Confirming an offer, or moving it, would answer for the guest.
  if (before.offeredUntil && before.status === "pending" && !input.answersOffer && next.status !== "cancelled") {
    if (touched.some((field) => !["tables", "notes", "occasion", "phone"].includes(field))) {
      return { ok: false, reason: "offered", current: before };
    }
  }

  if (before.waitingFor === "payment" && !input.settlesPayment) {
    const cancels = next.status === "cancelled" && touched.every((field) => field === "status");
    if (!cancels && touched.some((field) => !["notes", "occasion", "phone"].includes(field))) {
      return { ok: false, reason: "awaits_payment", current: before };
    }
  }

  // A status may only follow one it can follow (lib/reservation-status.ts).
  // A request the restaurant declined has one way back only: to an open
  // request again, about which the guest is told. It is not turned straight
  // into a confirmed reservation. The same holds for a request the guest
  // cancelled or that ran out unconfirmed (V2A-404): nobody said yes to it,
  // and it has no table.
  const requestEnding = before.status === "cancelled" ? await cancelledRequestEnding(restaurantId, id, tx) : null;
  if (!canChangeStatus(before.status, next.status, requestEnding !== null)) {
    return { ok: false, reason: "status", current: before, next: next.status, requestEnding };
  }

  if (touched.length === 0 && before.waitingFor === next.waitingFor) {
    await input.also?.(tx, { before, after: before, requestEnding });
    return { ok: true, before, after: before, changed: false, tablesChanged: false, requestEnding };
  }

  const now = input.now ?? new Date();
  // Yes to a group, or to a change, that has to leave a card or a deposit: it waits for that.
  const invitation =
    (before.status === "pending" || input.guestAsked) && next.status === "confirmed" && !input.settlesPayment
      ? await invitationFor(tx, before, next, { by: input.by, now, guestAsked: input.guestAsked })
      : null;
  if (invitation?.guarantee.usable) {
    patch = { ...patch, status: "pending", waitingFor: "payment" };
    next = applied(before, patch);
  }

  // Usually nothing is left to lock here (see the note on deadlocks above).
  await takeLocks(tx, before, next, held);
  if (claimsTables(before, next) || takesTablesNow(before, next)) {
    const own = await tx
      .select({ id: tables.id, name: tables.name, status: tables.status })
      .from(tables)
      .where(eq(tables.restaurantId, restaurantId));
    const tableById = new Map(own.map((t) => [t.id, t]));
    if (touched.includes("tables") && reservationTableIds(next).some((tableId) => !tableById.has(tableId))) {
      return { ok: false, reason: "invalid_table" };
    }
    const message = await tablesTaken(tx, before, next, tableById);
    if (message) return { ok: false, reason: "table_taken", message };
  } else if (touched.includes("tables")) {
    // The foreign key only knows `table_id`, and no restaurant.
    const wanted = reservationTableIds(next);
    const own = wanted.length
      ? await tx
          .select({ id: tables.id })
          .from(tables)
          .where(and(eq(tables.restaurantId, restaurantId), inArray(tables.id, wanted)))
      : [];
    if (own.length !== wanted.length) return { ok: false, reason: "invalid_table" };
  }

  const moved = touched.includes("date") || touched.includes("time");
  const [after] = await tx
    .update(reservations)
    .set({
      ...patch,
      // A reminder that went out named the old time: the new one is due
      // again, and so is the guest's answer to it.
      ...(moved ? { reminderSentAt: null, guestComingAt: null } : {}),
      // An offer to the waitlist that was accepted, or brought back after it
      // ended, is a reservation like any other.
      ...(before.offeredUntil && before.status !== next.status && next.status !== "cancelled" ? { offeredUntil: null } : {}),
      // A date of a series that somebody changed or cancelled on its own.
      ...(before.seriesId && !input.ofSeries && (next.status === "cancelled" || touched.some((field) => field !== "status"))
        ? { seriesException: true }
        : {}),
      // Somebody was here, or a person said that the no-show is none.
      ...(next.status === "seated" || before.status === "no_show" ? { autoNoShowOff: true } : {}),
      updatedAt: now,
    })
    .where(eq(reservations.id, id))
    .returning();

  // After a yes both sides know of it. Told as the request it was before; one
  // whose guest is just booking has been heard of by nobody.
  const told: Reservation = before.waitingFor === "payment" && (await wasInvited(tx, "reservation", id)) ? { ...before, waitingFor: "request" } : before;
  if (invitation) await invite(tx, invitation, after, { by: input.by, now, guestAsked: input.guestAsked });
  await paymentFollows(tx, { before, after, by: input.by, keep: input.keepPayment, refundFee: input.refundFee, now });

  // Billing (decision B4): a reservation that was counted against the plan
  // gives its unit back when it is cancelled before it starts, and is
  // counted again when it is restored. Both calls do nothing for
  // reservations that were never counted (phone, walk-in).
  if (after.status === "cancelled" && before.status !== "cancelled") {
    await releaseReservationQuota(tx, id, { now, unpaid: before.waitingFor === "payment" });
  } else if (before.status === "cancelled" && after.status !== "cancelled") {
    await restoreReservationQuota(tx, id, { now });
  }

  if (input.record !== false) {
    await recordReservationChanged(input.by, { ...input.record, before: told, after }, tx);
  }

  // The no-show count follows the status: up when a reservation becomes a
  // no-show, down again when that is taken back.
  if (countsNoShow(before, after)) {
    await tx
      .update(guests)
      .set({
        noShowCount:
          after.status === "no_show" ? sql`${guests.noShowCount} + 1` : sql`greatest(${guests.noShowCount} - 1, 0)`,
        updatedAt: now,
      })
      .where(and(eq(guests.id, after.guestId), eq(guests.restaurantId, restaurantId)));
  }

  // Table status follows the seated party (lib/table-state.ts): seating
  // occupies its tables, ending or moving it frees the ones it left.
  const tablesChanged = await syncTablesForReservation(tx, restaurantId, before, after);
  await settleChangeRequest(tx, after, now);
  await offerFollows(tx, before, after, now);
  await input.also?.(tx, { before: told, after, requestEnding });
  return { ok: true, before: told, after, changed: true, tablesChanged, requestEnding };
}

/** Does the reservation still wait for the guest to use the link in the confirmation mail? */
export async function awaitsVerification(tx: Tx | typeof db, reservationId: string): Promise<boolean> {
  const [open] = await tx
    .select({ id: bookingVerifications.id })
    .from(bookingVerifications)
    .where(and(eq(bookingVerifications.reservationId, reservationId), isNull(bookingVerifications.verifiedAt)))
    .limit(1);
  return !!open;
}

/**
 * The guest answered the reminder with "Wir kommen". Not a change of the
 * reservation, so nothing else follows. False when there is nothing to
 * answer (any more).
 */
export async function markGuestComing(restaurantId: string, id: string, now: Date = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(reservations)
      .set({ guestComingAt: now })
      .where(
        and(
          eq(reservations.id, id),
          eq(reservations.restaurantId, restaurantId),
          eq(reservations.status, "confirmed"),
          isNull(reservations.guestComingAt),
        ),
      )
      .returning();
    if (!row) return false;
    const [guest] = await tx.select().from(guests).where(eq(guests.id, row.guestId)).limit(1);
    await recordEvent(
      { guest: guest ?? null },
      {
        action: "reservation.guest_coming",
        restaurantId,
        entity: { type: "reservation", id, label: reservationLabel(row, guest ?? null) },
        realtime: { date: row.date },
      },
      tx,
    );
    return true;
  });
}

// ─── More than one reservation ──────────────────────────────────────

/**
 * Staff set a table free by hand: whoever was seated there has left. The
 * seated reservations at the table are completed and the other tables of a
 * combination are freed with it. Returns each reservation before and after,
 * for the webhooks. Takes the floor lock.
 */
export async function completeSeatedAtTable(
  tx: Tx,
  by: EventBy,
  restaurantId: string,
  tableId: string,
): Promise<Array<{ before: Reservation; after: Reservation }>> {
  await tx.execute(floorLock(restaurantId));
  const done: Array<{ before: Reservation; after: Reservation }> = [];
  for (const { id } of await seatedAtTable(tx, restaurantId, tableId)) {
    const change = await changeReservationIn(tx, {
      restaurantId,
      id,
      by,
      patch: (current) =>
        current.status === "seated" ? { status: "completed", ...statusMoments(current, "completed") } : null,
    });
    if (change.ok) done.push({ before: change.before, after: change.after });
  }
  return done;
}

/**
 * A table is about to be deleted: the reservations that still hold it lose
 * it. A combination that contained it is dissolved, or it would keep
 * blocking the partner tables. Takes the floor lock.
 */
export async function releaseTable(tx: Tx, by: EventBy, restaurantId: string, tableId: string): Promise<void> {
  await tx.execute(floorLock(restaurantId));
  const holding = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        inArray(reservations.status, [...HOLDING_STATUSES]),
        or(
          eq(reservations.tableId, tableId),
          sql`${reservations.combinedTableIds} @> ${JSON.stringify([tableId])}::jsonb`,
        ),
      ),
    )
    .orderBy(reservations.id);
  for (const { id } of holding) {
    await changeReservationIn(tx, {
      restaurantId,
      id,
      by,
      ofSeries: true,
      // The table is gone, also for a guest who is still paying.
      settlesPayment: true,
      patch: (current) =>
        reservationTableIds(current).includes(tableId)
          ? { tableId: current.tableId === tableId ? null : current.tableId, combinedTableIds: [] }
          : null,
    });
  }
}

/**
 * The guest is anonymised: every reservation goes to the stand-in guest and
 * loses what was written about the person. Slot, tables and status stay, so
 * there is nothing to check. Returns the ids.
 */
export async function detachGuestReservations(
  tx: Tx,
  input: { restaurantId: string; guestId: string; standInId: string; now: Date },
): Promise<string[]> {
  const rows = await tx
    .update(reservations)
    .set({ guestId: input.standInId, notes: null, occasion: null, customFields: null, phone: null, updatedAt: input.now })
    .where(and(eq(reservations.guestId, input.guestId), eq(reservations.restaurantId, input.restaurantId)))
    .returning({ id: reservations.id });
  return rows.map((r) => r.id);
}

/**
 * Two records of one guest become one (lib/guests/merge.ts): the
 * reservations of the second go to the first. Nothing else about them
 * changes. The caller has locked both guests. Returns the ids.
 */
export async function handOverReservations(
  tx: Tx,
  input: { restaurantId: string; fromGuestId: string; toGuestId: string; now: Date },
): Promise<string[]> {
  const rows = await tx
    .update(reservations)
    .set({ guestId: input.toGuestId, updatedAt: input.now })
    .where(and(eq(reservations.guestId, input.fromGuestId), eq(reservations.restaurantId, input.restaurantId)))
    .returning({ id: reservations.id });
  return rows.map((r) => r.id);
}
