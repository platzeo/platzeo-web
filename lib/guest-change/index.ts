/**
 * A guest changes the date, the time or the number of guests of a
 * reservation through the manage link.
 *
 * The rules are those of the booking page. When a table is free the change
 * is made at once. Otherwise, and where the restaurant confirms by hand, the
 * guest can send it as a request: the reservation stays as it is, with its
 * table, until the restaurant says yes (`acceptChangeRequest`).
 *
 * So does a change that no-show protection asks a card or a deposit for,
 * while the reservation has none. The guest reads the terms before asking;
 * with the yes the reservation waits for the payment, and lapses without it
 * (lib/payments/after-yes.ts).
 */
import { and, eq, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservationChangeRequests, reservations, restaurants } from "@/lib/db/schema";
import {
  adjacentDates,
  bookingLock,
  checkPartySize,
  isRequestMode,
  notBookableParams,
  NOT_BOOKABLE_CODES,
  resolveBookableSlot,
  shiftAt,
  timeToMinutes,
  turnoverMinutesFor,
  type ShiftLike,
} from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { loadBookingDays, tableColumns } from "@/lib/booking-days";
import type { BookingErrorCode, BookingErrorParams } from "@/lib/booking-errors";
import { loadOpening } from "@/lib/closures";
import { dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";
import { hoursOfDay } from "@/lib/opening-hours";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { queueReservationMail } from "@/lib/events/mail/guest-queue";
import { guaranteeOf, holdForPayment, type Guarantee } from "@/lib/payments/booking";
import { termsId, type PaymentKind, type PaymentLang } from "@/lib/payments/guarantee";
import { reservationLabel } from "@/lib/events/reservations";
import { shortDate } from "@/lib/events/diff";
import { awaitsVerification, changeReservationIn, type Reservation } from "@/lib/reservation-change";
import { largestGroup } from "@/lib/public-restaurant";
import { changedSince, type ReservationField } from "@/lib/reservation-revision";
import { reservationTableIds } from "@/lib/table-state";
import { hasPayment } from "./payment";
import { changeRefusal, type ChangeWish } from "./rules";

export type { ChangeWish } from "./rules";

export type GuestChangeResult =
  | { kind: "changed"; before: Reservation; after: Reservation }
  | { kind: "requested" }
  /** Not possible at once; the guest can send it as a request. `terms`: what a yes then asks for. */
  | { kind: "ask"; reason: AskReason; terms?: ChangeTerms }
  | { kind: "refused"; code: BookingErrorCode; params?: BookingErrorParams };

export type AskReason = "full" | "by_hand" | "payment";
/** `hours`: how long the guest has for the card or the deposit after the yes. */
export type ChangeTerms = { id: string; kind: PaymentKind; text: string; hours: number };

const refused = (code: BookingErrorCode, params?: BookingErrorParams): GuestChangeResult => ({ kind: "refused", code, params });

/** What the page shows a guest. A new table or a note of staff does not concern them. */
const VISIBLE_TO_GUESTS: readonly ReservationField[] = ["date", "time", "partySize", "status"];

/** Thrown to leave the transaction with an answer and without a trace. */
class Answer extends Error {
  constructor(readonly result: GuestChangeResult) {
    super(result.kind);
  }
}

/** A length staff set by hand stays; otherwise it follows the size of the party. */
function durationFor(
  restaurant: typeof restaurants.$inferSelect,
  current: Pick<Reservation, "partySize" | "durationMinutes">,
  partySize: number,
): number {
  const byHand = current.durationMinutes !== turnoverMinutesFor(restaurant, current.partySize);
  return byHand ? current.durationMinutes : turnoverMinutesFor(restaurant, partySize);
}

const movesTo = (current: Reservation, wish: ChangeWish) =>
  current.date !== wish.date || current.time.slice(0, 5) !== wish.time;

async function lockDays(tx: Tx, restaurantId: string, date: string) {
  for (const day of adjacentDates(date)) await tx.execute(bookingLock(restaurantId, day));
}

export async function changeByGuest(
  restaurant: typeof restaurants.$inferSelect,
  reservationId: string,
  wish: ChangeWish,
  options: {
    lang: PaymentLang;
    asRequest?: boolean;
    /** The terms the guest has read (`ChangeTerms.id`). */
    termsRead?: string;
    /** The revision the guest saw: what staff changed since is not undone. */
    revision?: number;
    now?: Date;
  },
): Promise<GuestChangeResult> {
  const now = options.now ?? new Date();
  // A group above the online maximum changes like it asked: the restaurant
  // answers. The size has to be one it takes such requests for.
  const isGroup = wish.partySize > restaurant.maxPartySize;
  const largest = isGroup ? await largestGroup(restaurant) : null;
  const guarantee = await guaranteeOf(restaurant, { ...wish, request: false, lang: options.lang }, now);
  const opening = await loadOpening(restaurant, wish.date);
  const { table: gate } = await loadBookingGate(restaurant, now);
  // A used-up allowance closes the page for new bookings. This one is
  // counted already.
  const open = gate.open || gate.reason === "quota" ? { open: true } : gate;

  /** Which rule of the booking page the wish breaks, else the shift it starts in. */
  const checkRules = (current: Reservation): ShiftLike | undefined => {
    const most = Math.max(restaurant.maxPartySize, largest ?? 0, isGroup ? current.partySize : 0);
    const house = { ...restaurant, maxPartySize: most };
    const moves = movesTo(current, wish);
    // Fewer guests at the same time are always welcome, also below or above
    // the sizes that can be booked.
    if (!moves && wish.partySize < current.partySize) return undefined;
    if (!moves) {
      const reason = checkPartySize(house, wish.partySize);
      if (reason) throw new Answer(refused(NOT_BOOKABLE_CODES[reason], notBookableParams(reason, house)));
      // The guests come at a time that may not be bookable any more. How many
      // may arrive then still holds.
      return shiftAt(hoursOfDay(opening, wish.date).shifts, timeToMinutes(wish.time)) ?? undefined;
    }
    const slot = resolveBookableSlot(
      house,
      hoursOfDay(opening, wish.date).shifts,
      wish.date,
      wish.time,
      wish.partySize,
      now,
      undefined,
      open,
    );
    if (!slot.ok) throw new Answer(refused(slot.code, slot.params));
    return slot.shift;
  };

  /** What protects the changed reservation and is missing. An open request of a group is asked with its yes anyway. */
  const missing = (current: Reservation): Guarantee | null => {
    const fewer = !movesTo(current, wish) && wish.partySize < current.partySize;
    return fewer || (isGroup && current.status === "pending") ? null : guarantee;
  };
  const ask = (reason: AskReason, due: Guarantee | null) =>
    new Answer({
      kind: "ask",
      reason,
      ...(due?.usable ? { terms: { id: termsId(due.terms), kind: due.terms.kind, text: due.terms.text, hours: restaurant.guaranteePayHours } } : {}),
    });

  try {
    return await db.transaction(async (tx): Promise<GuestChangeResult> => {
      // Nobody else takes a table on these days while this looks for one.
      await lockDays(tx, restaurant.id, wish.date);
      const days = await loadBookingDays(restaurant, wish.date, wish.date, {
        conn: tx,
        now,
        opening,
        exceptReservationId: reservationId,
      });

      const change = await changeReservationIn(tx, {
        restaurantId: restaurant.id,
        id: reservationId,
        by: { guest: null },
        now,
        patch: async (current) => {
          // Before the deadline: a visit that was moved has another one.
          const since = options.revision === undefined ? [] : changedSince(current, options.revision);
          if (since.some((field) => VISIBLE_TO_GUESTS.includes(field))) throw new Answer(refused("CHANGE_STALE"));
          const fewer = !movesTo(current, wish) && wish.partySize < current.partySize;
          const refusal = changeRefusal(current, restaurant, now, {
            awaitingGuest: await awaitsVerification(tx, current.id),
            hasPayment: await hasPayment(tx, current.id),
            fewerOnly: fewer,
          });
          if (refusal) {
            throw new Answer(refused(refusal, refusal === "CHANGE_TOO_LATE" ? { hours: restaurant.guestChangeHours } : undefined));
          }
          const moves = movesTo(current, wish);
          if (!moves && current.partySize === wish.partySize) throw new Answer(refused("CHANGE_NOTHING"));
          const shift = checkRules(current);
          const due = missing(current);

          const byHand =
            current.status === "confirmed" &&
            !fewer &&
            (restaurant.confirmationMode === "request" || isRequestMode(restaurant, wish.partySize));
          if (byHand) throw ask("by_hand", due);

          const durationMinutes = durationFor(restaurant, current, wish.partySize);
          const own = reservationTableIds(current);
          // Still a request: it needs no table before the restaurant answers.
          if (isGroup && current.status === "pending" && own.length === 0) return { ...wish, durationMinutes };
          const seated = days.seat({ ...wish, durationMinutes, shift, own });
          // Staff confirmed it without a table and look after the seat themselves.
          if (fewer && !seated.ok) return { partySize: wish.partySize };
          // A confirmed reservation never loses its table to a change.
          if (!seated.ok || (seated.tables.length === 0 && current.status === "confirmed")) {
            throw ask("full", due);
          }
          if (due?.usable) throw ask("payment", due);
          return { ...wish, durationMinutes, ...tableColumns(seated.tables) };
        },
        also: async (_tx, { before, after }) => {
          // The account takes nothing at the moment: as with a booking it goes through, and the row says so.
          const due = missing(before);
          if (due) await holdForPayment(tx, { reservation: after, guarantee: due, now });
          // A wish the restaurant has not answered is settled with this.
          await tx
            .update(reservationChangeRequests)
            .set({ status: "withdrawn", answeredAt: now })
            .where(and(eq(reservationChangeRequests.reservationId, after.id), eq(reservationChangeRequests.status, "open")));
          await queueReservationMail(tx, "reservation.changed", after, {
            moment: after.updatedAt,
            previous: before,
            byGuest: true,
            now,
          });
        },
      });
      if (change.ok) return { kind: "changed", before: change.before, after: change.after };
      if (change.reason === "not_found") return refused("RESERVATION_NOT_FOUND");
      // The rules were met and yet a table went: cannot happen under the locks.
      throw new Answer({ kind: "ask", reason: "full" });
    });
  } catch (err) {
    if (!(err instanceof Answer)) throw err;
    if (err.result.kind !== "ask" || !options.asRequest) return err.result;
    // Read first, then asked.
    if (err.result.terms && err.result.terms.id !== options.termsRead) return err.result;
    return askRestaurant(restaurant, reservationId, wish, now);
  }
}

/** Store the wish and tell the restaurant. A new one replaces the one before. */
async function askRestaurant(
  restaurant: { id: string; guestChangeHours: number },
  reservationId: string,
  wish: ChangeWish,
  now: Date,
): Promise<GuestChangeResult> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.id, reservationId), eq(reservations.restaurantId, restaurant.id)))
      .for("update");
    if (!current) return refused("RESERVATION_NOT_FOUND");
    const refusal = changeRefusal(current, restaurant, now);
    if (refusal) return refused(refusal, refusal === "CHANGE_TOO_LATE" ? { hours: restaurant.guestChangeHours } : undefined);
    await tx
      .update(reservationChangeRequests)
      .set({ status: "withdrawn", answeredAt: now })
      .where(and(eq(reservationChangeRequests.reservationId, reservationId), eq(reservationChangeRequests.status, "open")));
    const [request] = await tx
      .insert(reservationChangeRequests)
      .values({ restaurantId: restaurant.id, reservationId, ...wish, createdAt: now })
      .returning();
    const label = reservationLabel(current, await guestNameOf(tx, current.guestId));
    await recordEvent(
      { guest: await guestNameOf(tx, current.guestId) },
      {
        action: "reservation.change_requested",
        restaurantId: restaurant.id,
        entity: { type: "reservation", id: reservationId, label },
        summary: `Änderung gewünscht: ${label}, neu ${describeWish(wish)}`,
        realtime: { date: current.date },
        mail: { kind: "reservation.change_requested", entityId: reservationId, dedupe: request.id },
      },
      tx,
    );
    return { kind: "requested" };
  });
}

/** The guest takes the wish back; the reservation stands as it is. False: it is answered already. */
export async function withdrawChangeRequest(restaurantId: string, reservationId: string): Promise<boolean> {
  const rows = await db
    .update(reservationChangeRequests)
    .set({ status: "withdrawn", answeredAt: new Date() })
    .where(
      and(
        eq(reservationChangeRequests.restaurantId, restaurantId),
        eq(reservationChangeRequests.reservationId, reservationId),
        eq(reservationChangeRequests.status, "open"),
      ),
    )
    .returning({ id: reservationChangeRequests.id });
  return rows.length > 0;
}

export const describeWish = (wish: { date: string; time: string; partySize: number }) =>
  `${shortDate(wish.date)} ${wish.time.slice(0, 5)} Uhr, ${wish.partySize} Pers.`;

async function guestNameOf(tx: Tx, guestId: string) {
  const [guest] = await tx.execute<{ id: string; firstName: string; lastName: string }>(
    sql`SELECT id, first_name AS "firstName", last_name AS "lastName" FROM guests WHERE id = ${guestId}`,
  );
  return guest ?? null;
}

// ─── The restaurant answers ─────────────────────────────────────────

/** The open wishes for these reservations, by reservation. */
export async function openChangeRequests(reservationIds: readonly string[]) {
  if (reservationIds.length === 0) return new Map<string, ChangeWish>();
  const rows = await db
    .select()
    .from(reservationChangeRequests)
    .where(
      and(
        inArray(reservationChangeRequests.reservationId, [...reservationIds]),
        eq(reservationChangeRequests.status, "open"),
      ),
    );
  return new Map(
    rows.map((r) => [r.reservationId, { date: r.date, time: r.time.slice(0, 5), partySize: r.partySize } satisfies ChangeWish]),
  );
}

export type AnswerResult =
  | { ok: true; before: Reservation; after: Reservation }
  | { ok: false; reason: "gone" | "no_table" | "past" };

/**
 * Yes: the reservation moves, to a table of the restaurant that is free
 * then. Tables that are kept for the phone count as well. Without one
 * nothing changes, and staff move it themselves. Where a card or a deposit
 * is due, `after` waits for it (`waitingFor`), with the new table.
 */
export async function acceptChangeRequest(
  restaurant: typeof restaurants.$inferSelect,
  reservationId: string,
  by: EventBy,
  now: Date = new Date(),
): Promise<AnswerResult> {
  const [asked] = await db
    .select()
    .from(reservationChangeRequests)
    .where(
      and(
        eq(reservationChangeRequests.restaurantId, restaurant.id),
        eq(reservationChangeRequests.reservationId, reservationId),
        eq(reservationChangeRequests.status, "open"),
      ),
    )
    .limit(1);
  if (!asked) return { ok: false, reason: "gone" };
  const wish: ChangeWish = { date: asked.date, time: asked.time.slice(0, 5), partySize: asked.partySize };
  if (zonedDateTime(wish.date, wish.time) <= now) {
    await outdateChangeRequests(now);
    return { ok: false, reason: "past" };
  }
  const opening = await loadOpening(restaurant, wish.date);

  return db.transaction(async (tx): Promise<AnswerResult> => {
    await lockDays(tx, restaurant.id, wish.date);
    // The guest may have taken it back since staff saw it, or does so right
    // now: the wish stays locked until the reservation has moved. The
    // reservation first, as everywhere.
    await tx.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, reservationId)).for("update");
    const [still] = await tx
      .select({ status: reservationChangeRequests.status })
      .from(reservationChangeRequests)
      .where(eq(reservationChangeRequests.id, asked.id))
      .for("update");
    if (still?.status !== "open") return { ok: false, reason: "gone" };
    const days = await loadBookingDays(restaurant, wish.date, wish.date, {
      conn: tx,
      now,
      opening,
      exceptReservationId: reservationId,
      everyTable: true,
    });
    let full = false;
    const change = await changeReservationIn(tx, {
      restaurantId: restaurant.id,
      id: reservationId,
      by,
      now,
      guestAsked: true,
      patch: async (current) => {
        if (current.status !== "pending" && current.status !== "confirmed") return null;
        const durationMinutes = durationFor(restaurant, current, wish.partySize);
        const seated = days.seat({ ...wish, durationMinutes, own: reservationTableIds(current) });
        full = !seated.ok || (seated.tables.length === 0 && reservationTableIds(current).length > 0);
        if (!seated.ok || full) return null;
        return { ...wish, status: "confirmed", durationMinutes, ...tableColumns(seated.tables) };
      },
      also: async (_tx, { before, after }) => {
        // The mail with the link to the payment says the rest.
        if (after.waitingFor === "payment") return;
        await queueReservationMail(tx, before.status === "pending" ? "reservation.confirmed" : "reservation.changed", after, {
          moment: after.updatedAt,
          ...(before.status === "pending" ? {} : { previous: before, byGuest: true }),
          now,
        });
      },
    });
    if (change.ok) return { ok: true, before: change.before, after: change.after };
    return { ok: false, reason: full ? "no_table" : "gone" };
  });
}

/** Every minute: a change whose time has come cannot be answered any more. */
export async function outdateChangeRequests(now: Date = new Date()): Promise<number> {
  const today = dateStrInTz(now);
  const rows = await db
    .update(reservationChangeRequests)
    .set({ status: "outdated", answeredAt: now })
    .where(
      and(
        eq(reservationChangeRequests.status, "open"),
        or(
          lt(reservationChangeRequests.date, today),
          and(eq(reservationChangeRequests.date, today), lte(reservationChangeRequests.time, timeStrInTz(now))),
        ),
      ),
    )
    .returning({ id: reservationChangeRequests.id });
  return rows.length;
}

/** No: the reservation stands as it is, and the guest is told. */
export async function declineChangeRequest(
  restaurantId: string,
  reservationId: string,
  by: EventBy,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.id, reservationId), eq(reservations.restaurantId, restaurantId)))
      .for("update");
    if (!current) return false;
    const [asked] = await tx
      .update(reservationChangeRequests)
      .set({ status: "declined", answeredAt: now })
      .where(and(eq(reservationChangeRequests.reservationId, reservationId), eq(reservationChangeRequests.status, "open")))
      .returning();
    if (!asked) return false;
    const label = reservationLabel(current, await guestNameOf(tx, current.guestId));
    await recordEvent(
      by,
      {
        action: "reservation.change_declined",
        restaurantId,
        entity: { type: "reservation", id: reservationId, label },
        realtime: { date: current.date },
      },
      tx,
    );
    await queueReservationMail(tx, "reservation.change_declined", current, { moment: asked.id, now });
    return true;
  });
}
