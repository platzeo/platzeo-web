/**
 * A voucher that got lost is sent again. A new code or another address moves
 * the money on it to somebody else: that takes the right to manage vouchers,
 * the buyer hears of it at the address known so far, and the log names each.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { BillingError } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { vouchers } from "@/lib/db/schema";
import { recordEvent, type EventBy } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import { entityOf, inReach, type VoucherReach } from "./ledger";
import { replaceCode } from "./sell";

/** Answers with the code as it is now. */
export async function resendVoucher(order: {
  reach: VoucherReach;
  by: EventBy;
  voucherId: string;
  /** Lower case. Empty: nothing is sent. */
  email: string;
  newCode: boolean;
  mayManage: boolean;
}): Promise<string> {
  const { by, email, newCode } = order;
  return db.transaction(async (tx) => {
    let [voucher] = await tx
      .select()
      .from(vouchers)
      .where(and(eq(vouchers.id, order.voucherId), eq(vouchers.status, "active"), inReach(order.reach)))
      .for("update");
    if (!voucher) throw new BillingError("VOUCHER_UNKNOWN", "Diesen Gutschein gibt es nicht.", 404);
    const known = voucher.buyerEmail?.toLowerCase() ?? null;
    const moved = email !== "" && email !== known;
    if ((moved || newCode) && !order.mayManage) {
      throw new BillingError("VOUCHER_MANAGER_ONLY", "Einen neuen Code oder eine andere Adresse kann nur vergeben, wer Gutscheine auch auszahlen darf.", 403);
    }
    if (newCode) voucher = await replaceCode(tx, voucher, by);
    if (moved) {
      await tx.update(vouchers).set({ buyerEmail: email, updatedAt: new Date() }).where(eq(vouchers.id, voucher.id));
      await recordEvent(by, { action: "voucher.address_changed", entity: entityOf(voucher) }, tx);
    }
    // The mail with the voucher says it itself when it goes to the same address.
    if (known && (moved || (newCode && !email))) {
      await queueVoucherMail(tx, "voucher.changed", voucher, { moment: randomUUID(), payload: { snapshot: { email: known }, moved, newCode } });
    }
    if (email) {
      await queueVoucherMail(tx, "voucher.bought", voucher, { moment: randomUUID(), payload: { newCode } });
      await recordEvent(by, { action: "voucher.sent", entity: entityOf(voucher) }, tx);
    }
    return voucher.code;
  });
}
