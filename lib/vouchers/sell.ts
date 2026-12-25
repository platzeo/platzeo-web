/** Selling a voucher, on the booking page or over the counter. */
import { eq } from "drizzle-orm";
import { BillingError } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { voucherEntries, vouchers } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import { accountStillThere, openPayment } from "@/lib/payments/booking";
import type { PaymentAccount } from "@/lib/payments/account";
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";
import type { PaymentLink } from "@/lib/payments/token";
import { isSmallBusiness } from "@/lib/tickets/settings";
import { dispatchWebhook } from "@/lib/webhooks";
import { book, entityOf, type Voucher } from "./ledger";
import { deliver } from "./mail";
import { newCode } from "./new-code";
import { buyButton, checkoutTerms } from "./legal";
import { validUntil, voucherTitle } from "./rules";

export type VoucherWords = { recipientName: string; message: string; lang: PaymentLang };

/** The guest pays: the voucher waits for it (settle.ts) and has no value until then. */
export async function sellOnline(
  tx: Tx,
  order: VoucherWords & {
    restaurant: { id: string; orgId: string };
    cents: number;
    buyerEmail: string;
    /** Whom it is sent to, and when; null: the buyer hands it over. */
    deliver: { to: string; on: string } | null;
    account: PaymentAccount;
    browserKey?: string;
    now: Date;
  },
): Promise<{ voucher: Voucher; link: PaymentLink } | null> {
  const { restaurant, cents, lang, now } = order;
  if (!(await accountStillThere(tx, order.account))) return null;
  const smallBusiness = await isSmallBusiness(restaurant.orgId, tx);
  const [voucher] = await tx
    .insert(vouchers)
    .values({
      orgId: restaurant.orgId,
      restaurantId: restaurant.id,
      code: newCode(),
      value: cents,
      soldBy: "online",
      recipientName: order.recipientName,
      message: order.message,
      smallBusiness,
      buyerEmail: order.buyerEmail,
      deliverTo: order.deliver?.to ?? null,
      deliverOn: order.deliver?.on ?? null,
      lang,
    })
    .returning();
  const link = await openPayment(tx, {
    restaurantId: restaurant.id,
    subject: { type: "voucher", id: voucher.id },
    guestId: null,
    terms: {
      // Paid in full, like a ticket. Nothing takes place, so the day it is bought stands for the visit.
      kind: "ticket",
      title: voucherTitle(cents, lang),
      visit: now.toISOString(),
      deadline: now.toISOString(),
      partySize: 1,
      centsPerPerson: cents,
      amount: cents,
      request: false,
      lang,
      smallBusiness,
      text: checkoutTerms(validUntil(dateStrInTz(now)), smallBusiness, lang),
      button: buyButton(cents, lang),
    },
    account: order.account,
    usable: true,
    browserKey: order.browserKey,
    now,
  });
  return { voucher, link };
}

/** Paid: from now on it has its value. The voucher is locked. */
export async function issue(tx: Tx, voucher: Voucher, by: EventBy, userId: string | null, now: Date, actionId?: string): Promise<Voucher> {
  const [row] = await tx
    .update(vouchers)
    .set({ status: "active", issuedAt: now, validUntil: validUntil(dateStrInTz(now)), updatedAt: now })
    .where(eq(vouchers.id, voucher.id))
    .returning();
  await book(tx, { voucherId: row.id, kind: "issue", amount: row.value, restaurantId: row.restaurantId, createdBy: userId, ...(actionId ? { actionId } : {}) });
  await recordEvent(by, { action: "voucher.sold", restaurantId: row.restaurantId, entity: entityOf(row), meta: { cents: row.value, soldBy: row.soldBy } }, tx);
  if (row.buyerEmail) await queueVoucherMail(tx, "voucher.bought", row, { now });
  if (row.deliverTo && row.deliverOn && row.deliverOn <= dateStrInTz(now)) await deliver(tx, row, now);
  return row;
}

export const tellSold = (voucher: Voucher): void => {
  if (voucher.restaurantId) dispatchWebhook({ restaurantId: voucher.restaurantId, event: "voucher.sold", data: { voucher, balance: voucher.value, amount: voucher.value } });
};

/** Sold and paid in the restaurant. Pressed twice it is one voucher. */
export async function sellOverTheCounter(
  order: VoucherWords & {
    restaurantId: string;
    orgId: string | null;
    cents: number;
    paidWith: "cash" | "card";
    buyerEmail: string | null;
    by: EventBy;
    userId: string | null;
    actionId: string;
    now?: Date;
  },
): Promise<Voucher> {
  const now = order.now ?? new Date();
  const earlier = async () =>
    (
      await db
        .select({ voucher: vouchers })
        .from(voucherEntries)
        .innerJoin(vouchers, eq(vouchers.id, voucherEntries.voucherId))
        .where(eq(voucherEntries.actionId, order.actionId))
    )[0]?.voucher;
  const own = (found: Voucher): Voucher => {
    if (found.restaurantId !== order.restaurantId) throw new BillingError("VOUCHER_CHANGED", "Bitte laden Sie die Seite neu und versuchen Sie es noch einmal.", 409);
    // The answer to the first press got lost, and another amount was typed since.
    if (found.value !== order.cents) {
      throw new BillingError("VOUCHER_SOLD_ALREADY", `Der erste Versuch kam an: Ein Gutschein über ${formatCents(found.value, "de")} ist schon verkauft und steht in der Liste.`, 409);
    }
    return found;
  };
  const known = await earlier();
  if (known) return own(known);
  try {
    const voucher = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(vouchers)
        .values({
          orgId: order.orgId,
          restaurantId: order.restaurantId,
          code: newCode(),
          value: order.cents,
          soldBy: "counter",
          paidWith: order.paidWith,
          recipientName: order.recipientName,
          message: order.message,
          smallBusiness: await isSmallBusiness(order.orgId, tx),
          buyerEmail: order.buyerEmail,
          lang: order.lang,
          createdBy: order.userId,
        })
        .returning();
      return issue(tx, row, order.by, order.userId, now, order.actionId);
    });
    tellSold(voucher);
    return voucher;
  } catch (err) {
    // The same press at the same moment: the first one stands.
    const first = await earlier();
    if (first) return own(first);
    throw err;
  }
}

/** Lost or seen by somebody else: a new code, and the old one ends. The money on it stays as it is. */
export async function replaceCode(tx: Tx, voucher: Voucher, by: EventBy): Promise<Voucher> {
  const [row] = await tx
    .update(vouchers)
    .set({ code: newCode(), oldCodes: [...voucher.oldCodes, voucher.code], updatedAt: new Date() })
    .where(eq(vouchers.id, voucher.id))
    .returning();
  await recordEvent(by, { action: "voucher.code_replaced", entity: entityOf(row) }, tx);
  return row;
}
