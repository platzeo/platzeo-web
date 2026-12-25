import type { Metadata } from "next";
import { VouchersPage } from "@/components/admin/vouchers/vouchers-page";
import { isUuid } from "@/lib/api-errors";
import { readCode, showCode } from "@/lib/vouchers/code";

export const metadata: Metadata = { title: "Gutscheine", robots: { index: false, follow: false } };

/** `?code=` when a phone's own camera read the square code of a voucher, `?voucher=` from a mail to the owner. */
export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string | string[]; voucher?: string | string[] }> }) {
  const { code, voucher } = await searchParams;
  const read = readCode(code);
  return <VouchersPage code={read && showCode(read)} voucher={isUuid(voucher) ? voucher : null} />;
}
