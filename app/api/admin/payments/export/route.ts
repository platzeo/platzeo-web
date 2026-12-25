import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { csvFile, type CsvValue } from "@/lib/export/csv";
import { paymentsUnavailable } from "@/lib/payments/config";
import { ledger, monthBounds } from "@/lib/payments/ledger";
import { LEDGER_STATES } from "@/lib/payments/ledger-words";
import { ledgerAccess } from "@/lib/payments/ledger-access";
import { readPayouts } from "@/lib/payments/payouts";
import { authorize } from "@/lib/permissions/authorize";

const HEAD = [
  "Datum", "Restaurant", "Zahlung", "Tag der Reservierung", "Betrag", "Erstattet", "Zurückgebucht", "Stripe-Gebühr", "Platzeo-Gebühr", "Netto", "Auszahlung am", "Stand", "Stripe-Kennung",
];

/** "1234,50", as Excel reads it in German. */
const euro = (cents: number | null): string => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","));

/** GET /api/admin/payments/export?month=2026-12: the month as CSV for the tax adviser. No names of guests. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("payments.read");
  if (ctx instanceof Response) return ctx;
  const off = paymentsUnavailable();
  if (off) return off;
  const month = request.nextUrl.searchParams.get("month") ?? todayStr().slice(0, 7);
  if (!monthBounds(month)) return apiError("INVALID_PARAMETER", { error: "Der Monat muss im Format JJJJ-MM sein (month).", parameter: "month" });
  const access = await ledgerAccess(ctx);
  if (access?.account) await readPayouts(access.account);
  const rows = access ? await ledger(access.scope, month) : [];
  await recordEvent(ctx, { action: "payment.exported", summary: `Zahlungen ${month} als CSV geladen`, meta: { rows: rows.length } });
  return csvFile(`zahlungen-${month}.csv`, [
    HEAD,
    ...rows.map((r): CsvValue[] => [
      dateStrInTz(new Date(r.at)), r.restaurant, r.what, r.visit, euro(r.amount), euro(r.refunded), euro(r.calledBack), euro(r.stripeFee), euro(r.ourFee), euro(r.net),
      r.payout?.on, LEDGER_STATES[r.state], r.stripeId,
    ]),
  ]);
}
