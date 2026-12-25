import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { todayStr } from "@/lib/dates";
import { accountView } from "@/lib/payments/account";
import { paymentsUnavailable } from "@/lib/payments/config";
import { ledger, monthBounds } from "@/lib/payments/ledger";
import type { LedgerRow } from "@/lib/payments/ledger-words";
import { ledgerAccess } from "@/lib/payments/ledger-access";
import { nextPayout, readPayouts, type NextPayout } from "@/lib/payments/payouts";
import { authorize } from "@/lib/permissions/authorize";

export type LedgerAnswer = {
  month: string;
  /** Null: no Stripe account, nothing was ever paid. */
  account: { line: string | null; next: NextPayout | null } | null;
  /** Stripe did not answer: payouts and fees may be missing. */
  stale: boolean;
  severalRestaurants: boolean;
  rows: LedgerRow[];
};

/** GET /api/admin/payments?month=2026-12: what guests paid in a month, newest first. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("payments.read");
  if (ctx instanceof Response) return ctx;
  const off = paymentsUnavailable();
  if (off) return off;
  const month = request.nextUrl.searchParams.get("month") ?? todayStr().slice(0, 7);
  if (!monthBounds(month)) return apiError("INVALID_PARAMETER", { error: "Der Monat muss im Format JJJJ-MM sein (month).", parameter: "month" });

  const access = await ledgerAccess(ctx);
  const answer: LedgerAnswer = { month, account: null, stale: false, severalRestaurants: false, rows: [] };
  if (access) {
    const { account } = access;
    answer.stale = account !== null && !(await readPayouts(account));
    const view = access.wholeAccount && account?.orgId ? await accountView(account.orgId) : null;
    answer.account = {
      // Said only when something is to be done.
      line: view && view.state !== "ready" ? view.line : null,
      next: access.wholeAccount && account ? await nextPayout(account) : null,
    };
    answer.severalRestaurants = access.severalRestaurants;
    answer.rows = await ledger(access.scope, month);
  }
  return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
}
