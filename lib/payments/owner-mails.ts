/**
 * What the mails about payments to a restaurant's owner say, read when they
 * are sent (lib/events/mail/drain.ts), and which are due in the morning.
 */
import { and, asc, eq, gt, inArray, isNull, lte, notExists, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestPayments, guests, paymentAttempts, paymentDisputes, paymentRefunds, reservations, restaurantMailOutbox, vouchers, voucherWithdrawals } from "@/lib/db/schema";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { disputeNotice, feeDueNotice, refundFailedNotice, withdrawalNotice } from "@/lib/email/payment-notices";
import type { NoticeMail } from "@/lib/email/restaurant-notices";
import { reservationStart } from "@/lib/manage-links";
import { ofDeclaration } from "@/lib/vouchers/withdrawal";
import { paymentsConfigured } from "./config";
import { OPEN_DISPUTES, stillOwed, termsOf, type Payment } from "./store";
import { aboutLine, aboutPayment, adminTarget } from "./subjects";

type Built = { mail: NoticeMail; day?: string } | { skip: string };
type Reservation = typeof reservations.$inferSelect;

const aboutReservation = (r: Pick<Reservation, "date" | "time" | "partySize">, lastName: string | null): string =>
  aboutLine({ start: reservationStart(r), partySize: r.partySize, title: null, guest: { firstName: "", lastName: lastName ?? "", email: "", phone: null } });

/** What a payment was for, also when it has been deleted since. */
async function what(payment: Payment): Promise<{ about: string; ticket: boolean; target: Record<string, string> }> {
  const [about, accepted] = [await aboutPayment(db, payment), await termsOf(db, payment.id)];
  const { terms } = accepted ?? {};
  return {
    about: about
      ? aboutLine(about)
      : terms
        ? aboutLine({ start: new Date(terms.visit), partySize: terms.partySize, title: terms.title ?? null, guest: null })
        : "",
    ticket: payment.subjectType !== "reservation",
    target: about ? adminTarget(about) : {},
  };
}

export async function buildDisputeMail(
  disputeId: string,
  restaurant: { id: string; name: string },
  linkTo: (target: Record<string, string>) => string,
): Promise<Built> {
  const [row] = await db
    .select({ dispute: paymentDisputes, payment: guestPayments })
    .from(paymentDisputes)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentDisputes.paymentId))
    .where(and(eq(paymentDisputes.id, disputeId), eq(guestPayments.restaurantId, restaurant.id)));
  if (!row) return { skip: "gone" };
  if (!OPEN_DISPUTES.includes(row.dispute.state)) return { skip: "outdated" };
  const accepted = await termsOf(db, row.dispute.paymentId);
  const { about, ticket, target } = await what(row.payment);
  return {
    mail: disputeNotice({
      restaurant: restaurant.name,
      cents: row.dispute.amount,
      inquiry: row.dispute.state.startsWith("warning_"),
      about,
      ticket,
      terms: accepted && { text: accepted.terms.text, acceptedAt: accepted.acceptedAt },
      dueBy: row.dispute.dueBy,
      adminUrl: linkTo(target),
    }),
  };
}

export async function buildRefundFailedMail(
  refundId: string,
  restaurant: { id: string; name: string },
  linkTo: (target: Record<string, string>) => string,
): Promise<Built> {
  const [row] = await db
    .select({ refund: paymentRefunds, payment: guestPayments })
    .from(paymentRefunds)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .where(and(eq(paymentRefunds.id, refundId), eq(guestPayments.restaurantId, restaurant.id)));
  if (!row) return { skip: "gone" };
  const all = await db.select().from(paymentRefunds).where(eq(paymentRefunds.attemptId, row.refund.attemptId));
  if (!stillOwed(row.refund, all)) return { skip: "outdated" };
  const { about, ticket, target } = await what(row.payment);
  return {
    mail: refundFailedNotice({
      restaurant: restaurant.name,
      cents: row.refund.amount,
      about,
      ticket,
      emptyBalance: row.refund.errorCode === "balance_insufficient" || row.refund.errorCode === "insufficient_funds",
      adminUrl: linkTo(target),
    }),
  };
}

export async function buildWithdrawalMail(
  withdrawalId: string,
  restaurant: { id: string; name: string },
  linkTo: (target: Record<string, string>) => string,
): Promise<Built> {
  const rows = await db
    .select({ w: voucherWithdrawals, voucher: vouchers })
    .from(voucherWithdrawals)
    .leftJoin(vouchers, eq(vouchers.id, voucherWithdrawals.voucherId))
    .where(and(ofDeclaration(withdrawalId), eq(voucherWithdrawals.restaurantId, restaurant.id)));
  if (rows.length === 0) return { skip: "gone" };
  const { w } = rows[0];
  const named = rows.flatMap(({ voucher }) => (voucher ? [voucher] : []));
  return {
    mail: withdrawalNotice({
      restaurant: restaurant.name,
      name: w.name,
      contract: w.contract,
      email: w.email ?? "",
      receivedAt: w.receivedAt,
      vouchers: named.map((v) => ({ cents: v.value, soldAt: v.issuedAt!, own: !v.buyerEmail || v.buyerEmail.toLowerCase() === w.email?.toLowerCase() })),
      mailHeld: w.mailHeld,
      adminUrl: linkTo({ voucher: named.length === 1 ? named[0].id : "" }),
    }),
  };
}

/** Missed or cancelled too late, begun, with a card nobody has charged yet, and time left to do it. */
const feeStillPossible = (now: Date): SQL | undefined =>
  and(
    eq(guestPayments.kind, "card"),
    eq(guestPayments.status, "secured"),
    isNull(guestPayments.endedAt),
    isNull(guestPayments.cardRemovedAt),
    gt(guestPayments.chargeableUntil, now),
    // The visit has begun: 24 hours before the end of the time to collect.
    lte(guestPayments.chargeableUntil, new Date(now.getTime() + 24 * 3_600_000)),
    inArray(reservations.status, ["no_show", "cancelled"]),
    notExists(
      db
        .select({ id: paymentAttempts.id })
        .from(paymentAttempts)
        .where(and(eq(paymentAttempts.paymentId, guestPayments.id), eq(paymentAttempts.purpose, "collect"))),
    ),
  );

export async function buildFeeDueMail(
  restaurant: { id: string; name: string },
  linkTo: (target: Record<string, string>) => string,
  now: Date,
): Promise<Built> {
  const rows = await db
    .select({ payment: guestPayments, reservation: reservations, lastName: guests.lastName })
    .from(guestPayments)
    .innerJoin(reservations, eq(reservations.id, guestPayments.subjectId))
    .leftJoin(guests, eq(guests.id, reservations.guestId))
    .where(and(eq(guestPayments.restaurantId, restaurant.id), feeStillPossible(now)))
    .orderBy(asc(guestPayments.chargeableUntil));
  if (rows.length === 0) return { skip: "outdated" };
  const [first] = rows;
  return {
    mail: feeDueNotice({
      restaurant: restaurant.name,
      rows: rows.map((r) => ({
        about: aboutReservation(r.reservation, r.lastName),
        most: r.payment.amount - r.payment.taken,
        until: r.payment.chargeableUntil!,
      })),
      adminUrl: linkTo(rows.length === 1 ? { reservation: first.reservation.id } : { date: first.reservation.date }),
    }),
  };
}

/** Between these times of day, once per restaurant and day (the cron). */
const FROM_MINUTE = 8 * 60;
const UNTIL_MINUTE = 12 * 60;

export async function queueFeeDueMails(now: Date = new Date()): Promise<number> {
  const minute = minuteOfDayInTz(now);
  if (!paymentsConfigured() || minute < FROM_MINUTE || minute >= UNTIL_MINUTE) return 0;
  const due = await db
    .selectDistinct({ restaurantId: guestPayments.restaurantId })
    .from(guestPayments)
    .innerJoin(reservations, eq(reservations.id, guestPayments.subjectId))
    .where(and(sql`${guestPayments.restaurantId} IS NOT NULL`, feeStillPossible(now)));
  if (due.length === 0) return 0;
  const queued = await db
    .insert(restaurantMailOutbox)
    .values(due.map((d) => ({ restaurantId: d.restaurantId!, kind: "payment.fee_due", dedupeKey: `payment.fee_due:${dateStrInTz(now)}`, payload: {} })))
    .onConflictDoNothing({ target: [restaurantMailOutbox.restaurantId, restaurantMailOutbox.dedupeKey] })
    .returning({ id: restaurantMailOutbox.id });
  return queued.length;
}
