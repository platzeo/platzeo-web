/**
 * The payment step of a booking: what the restaurant asks for, holding the
 * place for it, and what the guest's browser needs to pay. Used by the
 * routes that book, the payment page and the forms.
 */
import { and, eq, isNull } from "drizzle-orm";
import type Stripe from "stripe";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { eventSignups, guestPayments, paymentAccounts, paymentAttempts, paymentTerms, resourceBookings, restaurants, type reservations } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { ticketCode } from "@/lib/tickets/code";
import { sellerLine } from "@/lib/tickets/seller";
import { boughtVoucher } from "@/lib/vouchers/bought";
import { voucherLetsGo } from "@/lib/vouchers/settle";
import { changeReservation } from "@/lib/reservation-change";
import { accountForPayment, refreshAccount, registerWalletHost, tellPaymentsStopped, type PaymentAccount } from "./account";
import { canCharge } from "./account-state";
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
  type PaymentKind,
  type PaymentLang,
  type PaymentSubject,
} from "./guarantee";
import { feeIsDue } from "./fee-due";
import { accountTakesNothing } from "./settle";
import { lockPayment, newKey, openAttempt, paymentOf, setPayment, termsOf, wakePaymentWork, type Payment } from "./store";
import { aboutPayment, type About } from "./subjects";
import { bookingLink, paymentPageUrl, paymentToken, type PaymentLink } from "./token";
import { vatText } from "./vat";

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
export function holdForPayment(
  tx: Tx,
  { reservation, guarantee, ...rest }: { reservation: Reservation; guarantee: Guarantee; browserKey?: string; invitedUntil?: Date; holdUntil?: Date; now: Date },
): Promise<PaymentLink> {
  return openPayment(tx, {
    ...guarantee,
    ...rest,
    restaurantId: reservation.restaurantId,
    subject: { type: "reservation", id: reservation.id },
    guestId: reservation.guestId,
  });
}

export type NewPayment = Guarantee & {
  restaurantId: string;
  subject: { type: PaymentSubject; id: string };
  guestId: string | null;
  /** Only the same browser gets the payment again without the link. */
  browserKey?: string;
  /** The restaurant said yes: the guest has a link and until then to pay. Else the place is held for 15 minutes. */
  invitedUntil?: Date;
  /** Another end than after 15 minutes: an offer from the waitlist runs longer. */
  holdUntil?: Date;
  now: Date;
};

/** The payment of anything, in the transaction that makes or accepts it. The caller sets `waitingFor`. */
export async function openPayment(tx: Tx, order: NewPayment): Promise<PaymentLink> {
  const { terms, account, usable, browserKey, invitedUntil, now } = order;
  const holdUntil = invitedUntil ?? order.holdUntil ?? new Date(now.getTime() + HOLD_MINUTES * 60_000);
  const [payment] = await tx
    .insert(guestPayments)
    .values({
      restaurantId: order.restaurantId,
      accountId: account.id,
      kind: terms.kind,
      subjectType: order.subject.type,
      subjectId: order.subject.id,
      guestId: order.guestId,
      amount: terms.amount,
      browserKeyHash: browserKey ? hashToken(browserKey) : null,
      chargeableUntil: terms.kind === "card" ? chargeableUntil(new Date(terms.visit)) : null,
      ...(usable
        ? {
            holdUntil,
            giveUpAt: new Date(holdUntil.getTime() + (GIVE_UP_MINUTES - HOLD_MINUTES) * 60_000),
            invitedAt: invitedUntil ? now : null,
          }
        : { status: "skipped" as const, endedAt: now }),
    })
    .returning();
  await tx.insert(paymentTerms).values({ paymentId: payment.id, terms, acceptedAt: now });
  // Whoever was sent a link may open it in days, and Stripe is asked within
  // hours of an attempt (attempts.ts): theirs begins when they are there.
  if (usable && !invitedUntil) await addAttempt(tx, payment);
  return bookingLink(payment);
}

async function addAttempt(tx: Tx, payment: Payment): Promise<string> {
  const [row] = await tx
    .insert(paymentAttempts)
    .values({
      paymentId: payment.id,
      idempotencyKey: newKey(),
      ...(payment.kind === "card" ? { purpose: "setup" } : { purpose: "pay", amount: payment.amount, fee: feeOf(payment.amount) }),
    })
    .returning({ id: paymentAttempts.id });
  return row.id;
}

/** The attempt the guest goes on with. After an invitation the first one, and another when the last one ended without a payment. */
async function attemptToGoOn(paymentId: string): Promise<string | null> {
  const open = await openAttempt(db, paymentId);
  if (open) return open.id;
  return db.transaction(async (tx) => {
    const payment = (await lockPayment(tx, paymentId))?.payment;
    if (payment?.status !== "open" || !payment.invitedAt || !payment.holdUntil || payment.holdUntil <= new Date()) return null;
    return (await openAttempt(tx, paymentId))?.id ?? (await addAttempt(tx, payment));
  });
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
export async function paymentFromSameBrowser(subjectId: string, browserKey: string | undefined, type: PaymentSubject = "reservation"): Promise<Payment | null> {
  const payment = await paymentOf(type, subjectId);
  return browserKey && payment?.browserKeyHash === hashToken(browserKey) ? payment : null;
}

/** What the browser gets to know about a payment. */
export type PaymentView = {
  /**
   * open: the guest can pay. done: the booking stands. expired: the table is
   * free again. refused: so is the place, because the restaurant's account
   * takes no payments. cancelled: somebody cancelled.
   */
  state: "open" | "done" | "expired" | "refused" | "cancelled";
  /** fee: a fee the bank declined, which the guest pays here. */
  purpose: "booking" | "fee";
  kind: PaymentKind;
  token: string;
  /** The payment page, for a form inside another website. */
  url: string;
  amount: number;
  text: string;
  button: string;
  /** Money that arrived too late or was cancelled and is on its way back, "160 €". */
  refund: string | null;
  /** What was booked, whatever it is. */
  reservation: { status: string; date: string; time: string; partySize: number };
  /** An event or an activity: its name, who sells it, and once it is paid the code for the door. */
  ticket: { title: string; seller: string; /** Behind the total; null: the terms say that none is charged. */ vat: string | null; code: string | null } | null;
  /** A voucher, which has no day: once it is paid what is on the sheet. The sheet itself is at `/api/booking/<slug>/voucher?token=`. */
  voucher: { code: string | null; validUntil: string | null } | null;
  /** The restaurant said yes and the place is kept until then, as an ISO string. */
  keptUntil: string | null;
  /** Null while Stripe does not answer, and when there is nothing to pay. */
  stripe: { publishableKey: string; account: string; clientSecret: string } | null;
};

const SELLER_COLUMNS = {
  slug: restaurants.slug,
  name: restaurants.name,
  address: restaurants.address,
  city: restaurants.city,
  phone: restaurants.phone,
  email: restaurants.email,
  impressum: restaurants.impressum,
};

async function loadView(paymentId: string) {
  const [row] = await db
    .select({ payment: guestPayments, restaurant: SELLER_COLUMNS, account: paymentAccounts })
    .from(guestPayments)
    .innerJoin(paymentAccounts, eq(paymentAccounts.id, guestPayments.accountId))
    .innerJoin(restaurants, eq(restaurants.id, guestPayments.restaurantId))
    .where(eq(guestPayments.id, paymentId))
    .limit(1);
  if (!row) return null;
  const [accepted, booked] = await Promise.all([termsOf(db, paymentId), aboutPayment(db, row.payment)]);
  return accepted && booked ? { ...row, booked, slug: row.restaurant.slug, terms: accepted.terms } : null;
}

type Row = NonNullable<Awaited<ReturnType<typeof loadView>>>;

function stateOf(payment: Payment, booked: About): PaymentView["state"] {
  if (payment.status === "open") return "open";
  if (payment.status === "expired") return payment.refusedAt ? "refused" : "expired";
  return payment.status === "cancelled" || booked.status === "cancelled" ? "cancelled" : "done";
}

const bookedView = (b: About): PaymentView["reservation"] => ({
  status: b.status,
  date: dateStrInTz(b.start),
  time: timeStrInTz(b.start),
  partySize: b.partySize,
});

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
    try {
      // One that Stripe knows may be paid already, so it is read in any case.
      const known = (await openAttempt(db, paymentId))?.stripeIntentId;
      // Read again only while the stored state says no: guests come back to it.
      const account = canCharge(row.account) ? row.account : await refreshAccount(row.account, 60_000);
      const attempt = known || canCharge(account) ? await attemptToGoOn(paymentId) : null;
      intent = attempt ? await startAttempt(attempt) : null;
      const underWay = intent?.status === "succeeded" || intent?.status === "processing";
      const refused = !underWay && (!canCharge(account) || (!!attempt && !intent && (await refusedByStripe(attempt))));
      if (refused) intent = null;
      if (refused && (await accountTakesNothing(paymentId))) await tellPaymentsStopped(account);
    } catch (err) {
      if (!(err instanceof StripeAway)) throw err;
      console.error("[payments] no answer from Stripe to a booking:", loggable(err));
    }
    row = (await loadView(paymentId))!;
    void registerWalletHost(row.account, slug);
  }

  const { payment, booked, terms, account } = row;
  const state = stateOf(payment, booked);
  const config = paymentsConfig();
  return {
    state,
    purpose: "booking",
    kind: payment.kind,
    token: paymentToken(link),
    url: paymentPageUrl(await guestOrigin(slug), link, terms.lang, payment.kind),
    amount: payment.amount,
    text: terms.text,
    button: terms.button,
    refund: state !== "done" && payment.refunded > 0 ? formatCents(payment.refunded, terms.lang) : null,
    reservation: bookedView(booked),
    ticket: booked.title
      ? {
          title: booked.title,
          seller: sellerLine(row.restaurant),
          // The tax of a voucher comes with what is eaten for it.
          vat: terms.smallBusiness || booked.type === "voucher" ? null : vatText(false, terms.lang),
          code: state === "done" && booked.type === "signup" ? ticketCode(booked.id) : null,
        }
      : null,
    voucher: booked.type === "voucher" ? await boughtVoucher(booked.id, state === "done") : null,
    keptUntil: state === "open" && payment.invitedAt ? (payment.holdUntil?.toISOString() ?? null) : null,
    stripe:
      state === "open" && config && intent?.client_secret
        ? { publishableKey: config.publishableKey, account: account.stripeAccountId!, clientSecret: intent.client_secret }
        : null,
  };
}

/** Stripe said no to the attempt. Without an answer nothing is decided. */
async function refusedByStripe(attemptId: string): Promise<boolean> {
  const [row] = await db.select({ state: paymentAttempts.state, code: paymentAttempts.errorCode }).from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
  return row?.state === "failed" && row.code !== "no_answer";
}

/** The same page for a fee the bank declined. Reads and shows; the guest's bank decides. */
async function feeView(
  row: Row,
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
  const waits = !now.endedAt && !now.withdrawnAt && !!now.expiresAt && now.expiresAt > new Date() && feeIsDue(fresh.payment, fresh.booked);
  const state = now.state === "succeeded" ? "done" : waits ? "open" : "cancelled";
  const { booked } = fresh;
  const config = paymentsConfig();
  return {
    state,
    purpose: "fee",
    kind: "deposit",
    token: paymentToken(link),
    url: paymentPageUrl(await guestOrigin(slug), link, terms.lang),
    amount: now.amount,
    ...feeTexts(
      { cents: now.amount, visit: booked.start, cancelled: booked.status === "cancelled", until: waits ? now.expiresAt : null },
      terms.lang,
    ),
    refund: null,
    reservation: bookedView(booked),
    ticket: null,
    voucher: null,
    keptUntil: null,
    stripe:
      state === "open" && config && intent?.client_secret
        ? { publishableKey: config.publishableKey, account: account.stripeAccountId!, clientSecret: intent.client_secret }
        : null,
  };
}

/** The guest goes back to choose something else: the place is free at once. Not after an invitation: closing the page is no "no". */
export async function leavePayment(paymentId: string, slug: string): Promise<void> {
  const row = await loadView(paymentId);
  if (row?.slug !== slug || row.payment.status !== "open" || row.payment.invitedAt) return;
  if (row.booked.type === "reservation") {
    await changeReservation({
      restaurantId: row.payment.restaurantId!,
      id: row.booked.id,
      by: { guest: null },
      patch: (current) =>
        current.status === "pending" && current.waitingFor === "payment" && !current.offeredUntil ? { status: "cancelled" } : null,
    });
    return;
  }
  // Nobody has heard of it, so nothing is said about it either.
  await db.transaction(async (tx) => {
    const locked = await lockPayment(tx, paymentId);
    if (locked?.payment.status !== "open") return;
    await setPayment(tx, paymentId, { status: "cancelled", endedAt: new Date() });
    const gone = { status: "cancelled" as const, waitingFor: null, updatedAt: new Date() };
    if (locked.subject?.type === "voucher") await voucherLetsGo(tx, locked.subject.row, new Date());
    else if (row.booked.type === "signup") await tx.update(eventSignups).set(gone).where(eq(eventSignups.id, row.booked.id));
    else await tx.update(resourceBookings).set(gone).where(eq(resourceBookings.id, row.booked.id));
    await wakePaymentWork(tx);
  });
}
