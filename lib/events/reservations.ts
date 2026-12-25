/**
 * Reservation events: the one place that decides how a reservation change is
 * worded in the audit log, what its diff contains, and whether devices are
 * notified. The mutation points (admin, staff app, booking page, manage
 * link, verification, cron) call one function each.
 *
 * Push rules decided here:
 *  - "New reservation": a reservation was created, or an online booking that
 *    needed its e-mail address confirmed has just been confirmed. A booking
 *    that still waits for that confirmation notifies nobody; it may never
 *    become real.
 *  - "Cancellation": by the guest or by staff. Not when an unconfirmed
 *    booking simply expires: nobody was told about it in the first place.
 *  - "Guest arrival": the status changes to `seated`. Platzeo has no separate
 *    "arrived" status; seating the guest is the check-in (the webhook event
 *    for it is labelled "Gast eingecheckt"). A walk-in that is entered as
 *    already seated counts as an arrival, not as a new reservation.
 *
 * Mail to the restaurant (lib/events/mail), decided here as well. Only for
 * what a guest did online, never for what staff enter:
 *  - a new booking: "request" while it waits for the restaurant, otherwise
 *    "confirmed". As with push, a booking that still waits for its e-mail
 *    confirmation causes nothing until the guest confirms the address.
 *  - a cancellation or a change through the manage link.
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, tables, type reservations } from "@/lib/db/schema";
import { reservationTableIds } from "@/lib/table-state";
import type { EventBy } from "./actor";
import { change, diff, shortDate, shortGuestName, shortTime, type Change } from "./diff";
import type { MailRequest } from "./mail/kinds";
import { recordEvent, type EventInput, type PushRequest, type Tx } from "./record";

type Reservation = typeof reservations.$inferSelect;
type GuestName = { id?: string | null; firstName?: string | null; lastName?: string | null };

const STATUS_SUMMARY: Record<string, string> = {
  pending: "Reservierung auf „offen“ gesetzt",
  confirmed: "Reservierung bestätigt",
  seated: "Gast platziert",
  completed: "Reservierung abgeschlossen",
  no_show: "Als nicht erschienen markiert",
  cancelled: "Reservierung storniert",
};

export function reservationLabel(r: Pick<Reservation, "date" | "time" | "partySize">, guest: GuestName | null): string {
  return `${shortGuestName(guest)}, ${shortDate(r.date)} ${shortTime(r.time)} Uhr, ${r.partySize} Pers.`;
}

async function guestOf(r: Reservation, given: GuestName | null | undefined, conn: Tx | typeof db): Promise<GuestName | null> {
  if (given) return given;
  const [row] = await conn
    .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName })
    .from(guests)
    .where(eq(guests.id, r.guestId))
    .limit(1);
  return row ?? null;
}

/** Every table of the reservation, "T1 + T2" for joined ones. */
async function tableChange(
  beforeRow: Reservation | null,
  afterRow: Reservation,
  conn: Tx | typeof db,
): Promise<Change[]> {
  const before = reservationTableIds(beforeRow);
  const after = reservationTableIds(afterRow);
  if (before.length === after.length && before.every((id) => after.includes(id))) return [];
  const ids = [...new Set([...before, ...after])];
  const rows = ids.length
    ? await conn.select({ id: tables.id, name: tables.name }).from(tables).where(inArray(tables.id, ids))
    : [];
  const name = (list: string[]) =>
    list.length ? list.map((id) => rows.find((t) => t.id === id)?.name ?? "Tisch").join(" + ") : null;
  return change("table", name(before), name(after));
}

function pushFor(kind: PushRequest["kind"], r: Reservation, guest: GuestName | null): PushRequest {
  return {
    kind,
    reservationId: r.id,
    payload: {
      guestName: shortGuestName(guest),
      date: r.date,
      time: shortTime(r.time),
      partySize: r.partySize,
    },
  };
}

/** The mail a new online booking causes, by what state it is in. null: none. */
function bookingMail(online: boolean, r: Reservation): MailRequest | null {
  if (!online) return null;
  if (r.status === "pending") return { kind: "reservation.request", entityId: r.id };
  if (r.status === "confirmed") return { kind: "reservation.confirmed", entityId: r.id };
  return null;
}

function base(r: Reservation, guest: GuestName | null): Pick<EventInput, "restaurantId" | "entity" | "realtime" | "meta"> {
  return {
    restaurantId: r.restaurantId,
    entity: { type: "reservation", id: r.id, label: reservationLabel(r, guest) },
    realtime: { date: r.date },
    meta: { source: r.source },
  };
}

/** A reservation was created (staff, device, booking page, embed, plugin). */
export async function recordReservationCreated(
  by: EventBy,
  input: {
    reservation: Reservation;
    guest?: GuestName | null;
    /** The guest still has to confirm the e-mail address. */
    awaitingVerification?: boolean;
    /** Booked like a guest books, also when a program did it through the API. */
    online?: boolean;
    /** One of many entered at once: only the first tells the devices and the open screens. */
    silent?: boolean;
    /** The guest still has to pay or to leave a card. */
    awaitingPayment?: boolean;
  },
  tx?: Tx,
): Promise<void> {
  try {
    const r = input.reservation;
    const guest = await guestOf(r, input.guest, tx ?? db);
    const common = { ...base(r, guest), ...(input.silent ? { realtime: false as const } : {}) };
    const label = common.entity!.label!;
    await recordEvent(
      by,
      {
        ...common,
        action: "reservation.created",
        summary: input.awaitingPayment
          ? `Reservierung angelegt, wartet auf die Zahlung des Gastes: ${label}`
          : input.awaitingVerification
            ? `Reservierung angelegt, E-Mail-Bestätigung steht aus: ${label}`
            : `Reservierung angelegt: ${label}`,
        changes: [...change("status", null, r.status), ...(await tableChange(null, r, tx ?? db))],
        push: input.awaitingVerification || input.awaitingPayment || input.silent
          ? null
          : pushFor(r.status === "seated" ? "reservation.arrived" : "reservation.created", r, guest),
        mail: input.awaitingVerification || input.awaitingPayment ? null : bookingMail(input.online ?? "guest" in by, r),
      },
      tx,
    );
  } catch (err) {
    console.error("[events] could not record reservation.created:", err);
  }
}

/**
 * A reservation changed. One entry whatever changed together; the action is
 * chosen by what matters most (cancelled, then another status, then details).
 */
export async function recordReservationChanged(
  by: EventBy,
  input: {
    before: Reservation;
    after: Reservation;
    guest?: GuestName | null;
    /** The unconfirmed or unpaid booking ran out of time; nobody acted. */
    expired?: boolean | "payment" | "invited";
    /** One of many changed at once: only the first tells the devices and the open screens. */
    silent?: boolean;
  },
  tx?: Tx,
): Promise<void> {
  try {
    const { before, after } = input;
    const conn = tx ?? db;
    const changes: Change[] = [
      ...diff(before, after, ["status", "date", "time", "partySize", "durationMinutes", "occasion"]),
      ...(await tableChange(before, after, conn)),
      // Notes can hold allergies and the like: that they changed is recorded, not what they say.
      ...((before.notes ?? "") !== (after.notes ?? "") ? [{ field: "notes", from: null, to: "(geändert)" }] : []),
      // The same for the number of the booking.
      ...((before.phone ?? "") !== (after.phone ?? "") ? [{ field: "phone", from: null, to: "(geändert)" }] : []),
    ];
    if (changes.length === 0) return;

    const guest = await guestOf(after, input.guest, conn);
    // A guest acting through the manage link is named after the reservation's guest.
    if ("guest" in by && !by.guest) by = { guest };
    const common = { ...base(after, guest), ...(input.silent ? { realtime: false as const } : {}) };
    const label = common.entity!.label!;
    const statusChanged = before.status !== after.status;
    const byGuest = "guest" in by;

    let event: EventInput;
    if (statusChanged && after.status === "cancelled") {
      event = input.expired
        ? {
            ...common,
            action: "reservation.expired",
            summary: `Reservierung verfallen, ${
              input.expired === "invited" ? "Karte oder Anzahlung fehlt" : input.expired === "payment" ? "nicht bezahlt" : "E-Mail-Adresse nicht bestätigt"
            }: ${label}`,
            changes,
            // The restaurant had said yes, or offered the table, and counts on them.
            ...(input.expired === "invited" || (input.expired === "payment" && before.offeredUntil)
              ? {
                  push: pushFor("reservation.cancelled", after, guest),
                  mail: { kind: "booking.unpaid" as const, entityId: after.id, payload: { of: "reservation", ...(before.offeredUntil ? { offer: true } : {}) } },
                }
              : {}),
          }
        : {
            ...common,
            action: "reservation.cancelled",
            summary: `Reservierung storniert: ${label}`,
            changes,
            // Nobody has heard of a booking that still waited for its payment.
            push: before.waitingFor === "payment" || input.silent ? null : pushFor("reservation.cancelled", after, guest),
            mail:
              byGuest && before.waitingFor !== "payment" ? { kind: "reservation.cancelled", entityId: after.id } : null,
          };
    } else if (statusChanged) {
      event = {
        ...common,
        action: "reservation.status",
        summary: `${STATUS_SUMMARY[after.status] ?? "Status geändert"}: ${label}`,
        changes,
        push: after.status === "seated" ? pushFor("reservation.arrived", after, guest) : null,
        mail: null,
      };
    } else {
      // A guest moved the reservation or changed the party: the restaurant
      // is told once per new state. (Notes alone are not worth a mail.)
      const moved =
        before.date !== after.date || before.time !== after.time || before.partySize !== after.partySize;
      event = {
        ...common,
        action: "reservation.updated",
        changes,
        mail:
          byGuest && moved
            ? {
                kind: "reservation.changed",
                entityId: after.id,
                dedupe: `${after.date}T${shortTime(after.time)}x${after.partySize}`,
                payload: {
                  previous: { date: before.date, time: shortTime(before.time), partySize: before.partySize },
                },
              }
            : null,
      };
    }
    await recordEvent(by, event, tx);
  } catch (err) {
    console.error("[events] could not record a reservation change:", err);
  }
}

/** The guest confirmed the e-mail address of an online booking. */
export async function recordReservationVerified(
  by: EventBy,
  input: { before: Reservation; after: Reservation; guest?: GuestName | null },
  tx?: Tx,
): Promise<void> {
  try {
    const guest = await guestOf(input.after, input.guest, tx ?? db);
    const common = base(input.after, guest);
    // In request mode the status stays "pending"; the entry is written anyway.
    const statusChange = change("status", input.before.status, input.after.status);
    await recordEvent(
      by,
      {
        ...common,
        action: "reservation.verified",
        summary: `E-Mail-Adresse bestätigt: ${common.entity!.label}`,
        ...(statusChange.length > 0 ? { changes: statusChange } : {}),
        // Now the restaurant hears about the booking.
        push: pushFor("reservation.created", input.after, guest),
        mail: bookingMail("guest" in by, input.after),
      },
      tx,
    );
  } catch (err) {
    console.error("[events] could not record reservation.verified:", err);
  }
}

const PAID_SUMMARY = {
  card: "Karte hinterlegt",
  deposit: "Anzahlung bezahlt",
  skipped: "Ohne Karte oder Anzahlung angenommen, das Stripe-Konto kann nichts annehmen",
};

/** An online booking no longer waits for its payment: from here on it is a booking like any other. */
export async function recordReservationPaid(
  by: EventBy,
  input: { before: Reservation; after: Reservation; guest?: GuestName | null; kind: keyof typeof PAID_SUMMARY },
  tx?: Tx,
): Promise<void> {
  try {
    const guest = await guestOf(input.after, input.guest, tx ?? db);
    const common = base(input.after, guest);
    const statusChange = change("status", input.before.status, input.after.status);
    await recordEvent(
      by,
      {
        ...common,
        action: "reservation.paid",
        summary: `${PAID_SUMMARY[input.kind]}: ${common.entity!.label}`,
        ...(statusChange.length > 0 ? { changes: statusChange } : {}),
        push: pushFor("reservation.created", input.after, guest),
        // Only guests book with a payment, by themselves or through a program.
        mail: bookingMail(true, input.after),
      },
      tx,
    );
  } catch (err) {
    console.error("[events] could not record reservation.paid:", err);
  }
}
