/**
 * The payment step of a booking: what the restaurant asks for, holding the
 * table for it, and what the guest's browser needs to pay. Used by the
 * reserve route, the payment page and the booking form.
 */
import { and, eq, isNull } from "drizzle-orm";
import type Stripe from "stripe";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { guestPayments, paymentAccounts, paymentAttempts, paymentTerms, reservations, restaurants } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { reservationStart } from "@/lib/manage-links";
import { changeReservation } from "@/lib/reservation-change";
import { accountForPayment, registerWalletHost, tellPaymentsStopped, type PaymentAccount } from "./account";
import { hashToken } from "@/lib/security";
import { loggable } from "@/lib/stripe-error";
import { PATIENCE_MS, StripeAway, readAttempt, startAttempt } from "./attempts";
import { paymentsConfig } from "./config";
import {
  GIVE_UP_MINUTES,
  HOLD_MINUTES,
  chargeableUntil,
  feeOf,
  feeTexts,
  formatCents,
  guaranteeFor,
  type AcceptedTerms,
  type PaymentLang,
} from "./guarantee";
import { feeIsDue } from "./fee-due";
import { goWithoutGuarantee } from "./settle";
import { newKey, openAttempt, paymentOfReservation, termsOf, type Payment } from "./store";
import { bookingLink, paymentPageUrl, paymentToken, type PaymentLink } from "./token";

type Restaurant = typeof restaurants.$inferSelect;
type Reservation = typeof reservations.$inferSelect;

export type Guarantee = {
  terms: AcceptedTerms;
  account: PaymentAccount;
  /** False: guests cannot pay to the account right now, the booking goes through without. */
  usable: boolean;
};

/** What this restaurant asks for this booking; null: nothing. */
export async function guaranteeOf(
  restaurant: Restaurant,
  booking: { date: string; time: string; partySize: number; request: boolean; lang: PaymentLang },
  now: Date = new Date(),
): Promise<Guarantee | null> {
  if (!paymentsConfig()) return null;
  const terms = guaranteeFor(restaurant, booking, now);
  if (!terms) return null;
  const { account, usable } = await accountForPayment(restaurant.orgId);
  return account ? { terms, account, usable } : null;
}

/**
 * Write the payment of a booking, in the transaction that makes it. With an
 * account that works the reservation waits for it; otherwise the row only
 * says that there is no guarantee. Answers the link to pay it.
 */
export async function holdForPayment(
  tx: Tx,
  {
    reservation,
    guarantee,
    browserKey,
    now,
  }: { reservation: Reservation; guarantee: Guarantee; browserKey: string | undefined; now: Date },
): Promise<PaymentLink> {
  const { terms, account, usable } = guarantee;
  const [payment] = await tx
    .insert(guestPayments)
    .values({
      restaurantId: reservation.restaurantId,
      accountId: account.id,
      kind: terms.kind,
      subjectType: "reservation",
      subjectId: reservation.id,
      guestId: reservation.guestId,
      amount: terms.amount,
      browserKeyHash: browserKey ? hashToken(browserKey) : null,
      chargeableUntil: terms.kind === "card" ? chargeableUntil(new Date(terms.visit)) : null,
      ...(usable
        ? {
            holdUntil: new Date(now.getTime() + HOLD_MINUTES * 60_000),
            giveUpAt: new Date(now.getTime() + GIVE_UP_MINUTES * 60_000),
          }
        : { status: "skipped" as const, endedAt: now }),
    })
    .returning({ id: guestPayments.id, createdAt: guestPayments.createdAt });
  await tx.insert(paymentTerms).values({ paymentId: payment.id, terms, acceptedAt: now });
  if (usable) {
    await tx.insert(paymentAttempts).values({
      paymentId: payment.id,
      idempotencyKey: newKey(),
      ...(terms.kind === "card" ? { purpose: "setup" } : { purpose: "pay", amount: terms.amount, fee: feeOf(terms.amount) }),
    });
  }
  return bookingLink(payment);
}

/** Still the organisation's account, locked against a disconnect until the booking is made. */
export async function accountStillThere(tx: Tx, account: PaymentAccount): Promise<boolean> {
  const [row] = await tx
    .select({ id: paymentAccounts.id })
    .from(paymentAccounts)
    .where(and(eq(paymentAccounts.id, account.id), isNull(paymentAccounts.disconnectedAt)))
    .for("share");
  return !!row;
}

/**
 * The payment of a booking that is made a second time, if the request comes
 * from the browser that made the first: it sends the same random key.
 * Anybody can type somebody else's address, date and time.
 */
export async function paymentFromSameBrowser(reservationId: string, browserKey: string | undefined): Promise<Payment | null> {
  const payment = await paymentOfReservation(reservationId);
  return browserKey && payment?.browserKeyHash === hashToken(browserKey) ? payment : null;
}

/** What the browser gets to know about a payment. */
export type PaymentView = {
  /**
   * open: the guest can pay. done: the booking stands. expired: the table is
   * free again. cancelled: somebody cancelled.
   */
  state: "open" | "done" | "expired" | "cancelled";
  /** fee: a fee the bank declined, which the guest pays here. */
  purpose: "booking" | "fee";
  kind: "card" | "deposit";
  token: string;
  /** The payment page, for a form inside another website. */
  url: string;
  amount: number;
  text: string;
  button: string;
  /** Money that arrived too late or was cancelled and is on its way back, "160 €". */
  refund: string | null;
  reservation: { status: string; date: string; time: string; partySize: number };
  /** Null while Stripe does not answer, and when there is nothing to pay. */
  stripe: { publishableKey: string; account: string; clientSecret: string } | null;
};

async function loadView(paymentId: string) {
  const [row] = await db
    .select({ payment: guestPayments, reservation: reservations, slug: restaurants.slug, account: paymentAccounts })
    .from(guestPayments)
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .innerJoin(reservations, eq(reservations.id, guestPayments.subjectId))
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .where(eq(guestPayments.id, paymentId))
    .limit(1);
  if (!row) return null;
  const accepted = await termsOf(db, paymentId);
  return accepted ? { ...row, terms: accepted.terms } : null;
}

function stateOf(payment: Payment, reservation: Reservation): PaymentView["state"] {
  if (payment.status === "open") return "open";
  if (payment.status === "expired") return "expired";
  return payment.status === "cancelled" || reservation.status === "cancelled" ? "cancelled" : "done";
}

/**
 * The payment as it stands at Stripe now, for the guest: asked when they
 * come back, and to start or continue. The browser's word about it does not
 * count. Shows what the link was made for: the booking, or one collection of a
 * fee. Null: no such payment under this restaurant, or the link is too old.
 */
export async function guestPayment(
  link: PaymentLink,
  slug: string,
  /** `stored`: what we know already, for a form that only waits for another window. */
  options: { stored?: boolean } = {},
): Promise<PaymentView | null> {
  const { paymentId } = link;
  if (link.until < new Date()) return null;
  let row = await loadView(paymentId);
  if (!row || row.slug !== slug) return null;
  if (link.collection) return feeView(row, link, slug, options);

  let intent: Stripe.PaymentIntent | Stripe.SetupIntent | null = null;
  if (row.payment.status === "open" && !options.stored) {
    const attempt = await openAttempt(db, paymentId);
    try {
      intent = attempt ? await startAttempt(attempt.id) : null;
      // Stripe does not make the payment: a broken account must not cost the booking.
      if (attempt && !intent && (await goWithoutGuarantee(paymentId))) await tellPaymentsStopped(row.account);
    } catch (err) {
      if (!(err instanceof StripeAway)) throw err;
      console.error("[payments] no answer from Stripe to a booking:", loggable(err));
    }
    row = (await loadView(paymentId))!;
    void registerWalletHost(row.account, slug);
  }

  const { payment, reservation, terms, account } = row;
  const state = stateOf(payment, reservation);
  const config = paymentsConfig();
  return {
    state,
    purpose: "booking",
    kind: payment.kind,
    token: paymentToken(link),
    url: paymentPageUrl(await guestOrigin(slug), link, terms.lang),
    amount: payment.amount,
    text: terms.text,
    button: terms.button,
    refund: state !== "done" && payment.refunded > 0 ? formatCents(payment.refunded, terms.lang) : null,
    reservation: {
      status: reservation.status,
      date: reservation.date,
      time: reservation.time.slice(0, 5),
      partySize: reservation.partySize,
    },
    stripe:
      state === "open" && config && intent?.client_secret
        ? { publishableKey: config.publishableKey, account: account.stripeAccountId!, clientSecret: intent.client_secret }
        : null,
  };
}

/** The same page for a fee the bank declined. Reads and shows; the guest's bank decides. */
async function feeView(
  row: NonNullable<Awaited<ReturnType<typeof loadView>>>,
  link: PaymentLink,
  slug: string,
  options: { stored?: boolean },
): Promise<PaymentView | null> {
  const { terms, account } = row;
  const mine = and(eq(paymentAttempts.id, link.collection!), eq(paymentAttempts.paymentId, row.payment.id));
  const [fee] = await db.select().from(paymentAttempts).where(mine);
  if (!fee) return null;
  let intent: Stripe.PaymentIntent | Stripe.SetupIntent | null = null;
  if (!fee.endedAt && !options.stored) {
    try {
      intent = await readAttempt(fee.id, { waitMs: PATIENCE_MS });
    } catch (err) {
      if (!(err instanceof StripeAway)) throw err;
      console.error("[payments] no answer from Stripe to a fee:", loggable(err));
    }
  }
  const [now] = await db.select().from(paymentAttempts).where(mine);
  const fresh = (await loadView(row.payment.id))!;
  const waits = !now.endedAt && !now.withdrawnAt && !!now.expiresAt && now.expiresAt > new Date() && feeIsDue(fresh.payment, fresh.reservation);
  const state = now.state === "succeeded" ? "done" : waits ? "open" : "cancelled";
  const { reservation } = fresh;
  const config = paymentsConfig();
  return {
    state,
    purpose: "fee",
    kind: "deposit",
    token: paymentToken(link),
    url: paymentPageUrl(await guestOrigin(slug), link, terms.lang),
    amount: now.amount,
    ...feeTexts(
      { cents: now.amount, visit: reservationStart(reservation), cancelled: reservation.status === "cancelled", until: waits ? now.expiresAt : null },
      terms.lang,
    ),
    refund: null,
    reservation: {
      status: reservation.status,
      date: reservation.date,
      time: reservation.time.slice(0, 5),
      partySize: reservation.partySize,
    },
    stripe:
      state === "open" && config && intent?.client_secret
        ? { publishableKey: config.publishableKey, account: account.stripeAccountId!, clientSecret: intent.client_secret }
        : null,
  };
}

/** The guest goes back to choose another time: the table is free at once. */
export async function leavePayment(paymentId: string, slug: string): Promise<void> {
  const row = await loadView(paymentId);
  if (row?.slug !== slug || row.payment.status !== "open") return;
  await changeReservation({
    restaurantId: row.reservation.restaurantId,
    id: row.reservation.id,
    by: { guest: null },
    patch: (current) =>
      current.status === "pending" && current.waitingFor === "payment" ? { status: "cancelled" } : null,
  });
}
