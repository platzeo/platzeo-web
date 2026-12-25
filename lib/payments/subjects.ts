/**
 * What a payment is for: a reservation, an event sign-up, an activity
 * booking or a gift voucher. The core knows amounts, attempts and refunds; everything that
 * depends on the subject is answered here, once per type:
 *
 *  - `lockSubject`, `waitsForPayment`: the row and whether it is held.
 *  - `subjectGoesAhead`, `subjectLetsGo`: the money is there, or it will not
 *    come and the place is free again.
 *  - `queueRefundMail`: the mail about money that goes back.
 *  - `subjectMoneyMoved`: a refund or a dispute was written down or changed.
 *  - `aboutPayments`: what lists, mails and the payment page say about it.
 *
 * Another type adds its answers here and nothing else in the core.
 */
import { eq, inArray } from "drizzle-orm";
import { eventSignups, events, guests, reservations, resourceBookings, resources, vouchers } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import type { EventBy, Tx } from "@/lib/events";
import { shortGuestName } from "@/lib/events/diff";
import { reservationLabel } from "@/lib/events/reservations";
import { queueActivityMail, queueReservationMail, queueSignupMail, queueVoucherMail } from "@/lib/events/mail/guest-queue";
import { reservationStart } from "@/lib/manage-links";
import { bookingAuditLabel } from "@/lib/resource-admin";
import { ticketLetsGo, ticketPaid } from "@/lib/tickets/settle";
import type { Dated } from "@/lib/tickets/terms";
import { balanceOf, balancesOf, entityOf, followMoney, type Voucher } from "@/lib/vouchers/ledger";
import { voucherLetsGo, voucherPaid } from "@/lib/vouchers/settle";
import type { AfterCommit } from "./announce";
import { formatCents, formatMoment, type PaymentSubject } from "./guarantee";
import { reservationLetsGo, reservationPaid } from "./settle-reservation";
import type { Conn, Payment } from "./store";

type Reservation = typeof reservations.$inferSelect;
type Signup = typeof eventSignups.$inferSelect;
type Booking = typeof resourceBookings.$inferSelect;

export type TicketSubject =
  | { type: "signup"; row: Signup; event: typeof events.$inferSelect }
  | { type: "activity"; row: Booking; resource: typeof resources.$inferSelect };
export type Subject = { type: "reservation"; row: Reservation } | { type: "voucher"; row: Voucher } | TicketSubject;

/** The row a payment is for, locked until the end of the transaction. Null: deleted. */
export async function lockSubject(tx: Tx, type: PaymentSubject, id: string): Promise<Subject | null> {
  if (type === "reservation") {
    const [row] = await tx.select().from(reservations).where(eq(reservations.id, id)).for("update");
    return row ? { type, row } : null;
  }
  if (type === "voucher") {
    const [row] = await tx.select().from(vouchers).where(eq(vouchers.id, id)).for("update");
    return row ? { type, row } : null;
  }
  if (type === "signup") {
    const [row] = await tx.select().from(eventSignups).where(eq(eventSignups.id, id)).for("update");
    const [event] = row ? await tx.select().from(events).where(eq(events.id, row.eventId)) : [];
    return row && event ? { type, row, event } : null;
  }
  const [row] = await tx.select().from(resourceBookings).where(eq(resourceBookings.id, id)).for("update");
  const [resource] = row ? await tx.select().from(resources).where(eq(resources.id, row.resourceId)) : [];
  return row && resource ? { type, row, resource } : null;
}

export const waitsForPayment = (subject: Subject | null): subject is Subject =>
  subject?.row.status === "pending" && (subject.type === "voucher" || subject.row.waitingFor === "payment");

/** Paid, or the restaurant's account cannot take it and it goes ahead without (`payment.status` is "skipped"). */
export const subjectGoesAhead = (tx: Tx, subject: Subject, payment: Payment, after: AfterCommit, now: Date): Promise<void> =>
  subject.type === "reservation"
    ? reservationPaid(tx, subject.row, payment, after, now)
    : subject.type === "voucher"
      ? voucherPaid(tx, subject.row, after, now)
      : ticketPaid(tx, subject, payment, after, now);

/** The payment will not come: the place is free again. */
export const subjectLetsGo = (tx: Tx, subject: Subject, payment: Payment, after: AfterCommit, now: Date): Promise<void> =>
  subject.type === "reservation"
    ? reservationLetsGo(tx, subject.row, payment, after, now)
    : subject.type === "voucher"
      ? voucherLetsGo(tx, subject.row, now)
      : ticketLetsGo(tx, subject, payment, after, now);

/**
 * What went back of a payment, or what the bank holds or took, has changed.
 * For a subject that keeps an amount of its own next to the payment. Called
 * in the transaction that writes the refund or the dispute down, with the
 * subject and the payment locked, so the two can never differ. Asks Stripe
 * nothing. A reservation, a sign-up and an activity have no such amount,
 * a voucher has what is left on it.
 */
export async function subjectMoneyMoved(tx: Tx, payment: Pick<Payment, "id" | "subjectType" | "subjectId">): Promise<void> {
  if (payment.subjectType !== "voucher") return;
  const [voucher] = await tx.select().from(vouchers).where(eq(vouchers.id, payment.subjectId));
  if (voucher) await followMoney(tx, voucher);
}

/** What the restaurant can still give back of the `most` that is left of the payment: of a voucher only what was not spent. */
export const mostOfSubject = async (conn: Conn, payment: Pick<Payment, "subjectType" | "subjectId">, most: number): Promise<number> =>
  payment.subjectType === "voucher" ? Math.min(most, await balanceOf(conn, payment.subjectId)) : most;

export async function queueRefundMail(tx: Tx, subject: Subject, refundId: string): Promise<void> {
  const about = { moment: refundId, refundId };
  if (subject.type === "reservation") await queueReservationMail(tx, "reservation.refund", subject.row, about);
  else if (subject.type === "voucher") await queueVoucherMail(tx, "voucher.refund", subject.row, about);
  else if (subject.type === "signup") {
    await queueSignupMail(tx, "signup.refund", subject.event.restaurantId, subject.event, subject.row, about);
  } else await queueActivityMail(tx, "activity.refund", subject.row, about);
}

/** For the activity log: what an entry is filed under. */
export async function subjectEntity(tx: Tx, subject: Subject): Promise<{ type: string; id: string; label: string; date: string }> {
  if (subject.type === "voucher") return { ...entityOf(subject.row), date: dateStrInTz(subject.row.createdAt) };
  if (subject.type === "signup") {
    const { row, event } = subject;
    return { type: "event_signup", id: row.id, label: `${shortGuestName(row)}, ${event.title}`, date: dateStrInTz(event.startsAt) };
  }
  const [guest] = await tx.select().from(guests).where(eq(guests.id, subject.row.guestId)).limit(1);
  if (subject.type === "reservation") {
    return { type: "reservation", id: subject.row.id, label: reservationLabel(subject.row, guest ?? null), date: subject.row.date };
  }
  const { row, resource } = subject;
  return { type: "resource_booking", id: row.id, label: bookingAuditLabel(guest, resource.name, row.startsAt), date: dateStrInTz(row.startsAt) };
}

/** The entity type of a subject in the activity log. */
export const ENTITY_OF: Record<PaymentSubject, string> = { reservation: "reservation", signup: "event_signup", activity: "resource_booking", voucher: "voucher" };

/** What is known about the subject of a payment, whatever it is. */
export type About = {
  type: PaymentSubject;
  id: string;
  status: string;
  start: Date;
  end: Date | null;
  partySize: number;
  /** The event or the activity. */
  title: string | null;
  /** Of a sign-up: the event. */
  eventId: string | null;
  guest: { firstName: string; lastName: string; email: string; phone: string | null } | null;
  /** Of an event or an activity: what decides until when the money comes back (lib/tickets/terms.ts). */
  dated: Dated | null;
  /** A voucher has no day and no guests: this is all to say about it. */
  line?: string;
};

/** In one go for a list. A payment whose subject was deleted has no entry. */
export async function aboutPayments(
  conn: Conn,
  payments: Pick<Payment, "id" | "subjectType" | "subjectId">[],
): Promise<Map<string, About>> {
  const idsOf = (type: PaymentSubject) => payments.filter((p) => p.subjectType === type).map((p) => p.subjectId);
  const [tables, signups, activities, bought] = [idsOf("reservation"), idsOf("signup"), idsOf("activity"), idsOf("voucher")];
  const found = new Map<string, About>();
  if (tables.length > 0) {
    const rows = await conn
      .select({ row: reservations, guest: guests })
      .from(reservations)
      .leftJoin(guests, eq(guests.id, reservations.guestId))
      .where(inArray(reservations.id, tables));
    for (const { row, guest } of rows) {
      found.set(row.id, {
        type: "reservation", id: row.id, status: row.status, start: reservationStart(row), end: null,
        partySize: row.partySize, title: null, eventId: null, guest, dated: null,
      });
    }
  }
  if (signups.length > 0) {
    const rows = await conn
      .select({ row: eventSignups, event: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(inArray(eventSignups.id, signups));
    for (const { row, event } of rows) {
      found.set(row.id, {
        type: "signup", id: row.id, status: row.status, start: event.startsAt, end: event.endsAt,
        partySize: row.partySize, title: event.title, eventId: event.id, guest: row,
        dated: { start: event.startsAt, refundHours: event.refundHours, movedAt: event.movedAt },
      });
    }
  }
  if (activities.length > 0) {
    const rows = await conn
      .select({ row: resourceBookings, name: resources.name, hours: resources.cancellationHours, guest: guests })
      .from(resourceBookings)
      .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
      .leftJoin(guests, eq(guests.id, resourceBookings.guestId))
      .where(inArray(resourceBookings.id, activities));
    for (const { row, name, hours, guest } of rows) {
      found.set(row.id, {
        type: "activity", id: row.id, status: row.status, start: row.startsAt, end: row.endsAt,
        partySize: row.partySize, title: name, eventId: null, guest,
        dated: { start: row.startsAt, refundHours: hours, movedAt: null },
      });
    }
  }
  if (bought.length > 0) {
    const rows = await conn.select().from(vouchers).where(inArray(vouchers.id, bought));
    const left = await balancesOf(conn, bought);
    for (const row of rows) {
      const { spent } = left.get(row.id) ?? { spent: 0 };
      const title = entityOf(row).label;
      found.set(row.id, {
        type: "voucher", id: row.id, status: row.status, start: row.createdAt, end: null, partySize: 1, title, eventId: null, guest: null, dated: null,
        // What was spent is gone when the bank takes the money back.
        line: spent > 0 ? `${title}, davon ${formatCents(spent, "de")} eingelöst` : title,
      });
    }
  }
  return new Map(payments.flatMap((p) => (found.has(p.subjectId) ? [[p.id, found.get(p.subjectId)!] as const] : [])));
}

export const aboutPayment = async (conn: Conn, payment: Pick<Payment, "id" | "subjectType" | "subjectId">) =>
  (await aboutPayments(conn, [payment])).get(payment.id) ?? null;

/** "Müller, 8 Personen, Fr., 8.1., 19:00 Uhr", with the event or the activity in front of the day. */
export function aboutLine(about: Pick<About, "start" | "partySize" | "title" | "guest" | "line">): string {
  if (about.line) return about.line;
  const party = about.partySize === 1 ? "1 Person" : `${about.partySize} Personen`;
  return [about.guest?.lastName?.trim(), party, about.title, formatMoment(about.start, "de")].filter(Boolean).join(", ");
}

/** Where a mail to the owner leads to (/admin/open). */
export const adminTarget = (about: Pick<About, "type" | "id" | "eventId">): Record<string, string> =>
  about.type === "voucher" ? { voucher: about.id } : about.type === "reservation" ? { reservation: about.id } : about.type === "signup" ? { event: about.eventId ?? "" } : { activity: about.id };

/** Somebody of the restaurant did it, or a program with its rights; not the guest and not the clock. */
export const byRestaurant = (by: EventBy): boolean => !("guest" in by) && !("system" in by);
