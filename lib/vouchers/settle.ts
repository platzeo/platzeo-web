/** What a payment does to its voucher (lib/payments/subjects.ts): it has its value, or nothing became of it. */
import { eq } from "drizzle-orm";
import { vouchers } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import type { AfterCommit } from "@/lib/payments/announce";
import type { Voucher } from "./ledger";
import { issue, tellSold } from "./sell";

export async function voucherPaid(tx: Tx, voucher: Voucher, after: AfterCommit, now: Date): Promise<void> {
  const row = await issue(tx, voucher, { guest: null }, null, now);
  after.push(() => tellSold(row));
}

/** Not paid in time, or the guest went back. Nobody has heard of it. */
export async function voucherLetsGo(tx: Tx, voucher: Voucher, now: Date): Promise<void> {
  await tx.update(vouchers).set({ status: "cancelled", updatedAt: now }).where(eq(vouchers.id, voucher.id));
}
