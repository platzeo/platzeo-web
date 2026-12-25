import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { dateStrInTz, daysBetweenStr, isDateStr, timeStrInTz } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { csvFile, type CsvValue } from "@/lib/export/csv";
import { authorize } from "@/lib/permissions/authorize";
import { ENTRY_WORDS, SOLD_WORDS, bookScope, movements } from "@/lib/vouchers/books";
import { showCode } from "@/lib/vouchers/code";
import { openOn } from "@/lib/vouchers/ledger";

const MAX_DAYS = 3660;

/** "1234,50", as Excel reads it in German. */
const euro = (cents: number): string => (cents / 100).toFixed(2).replace(".", ",");
/** Enough to tell two apart in a list. The whole code is money. */
const short = (code: string): string => `…${showCode(code).slice(-4)}`;

/**
 * GET /api/admin/vouchers/export?from=&to=: every sale, redemption and refund as CSV.
 * GET /api/admin/vouchers/export?open=<day>: the vouchers with what is left on them at the end of that day.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("vouchers.manage");
  if (ctx instanceof Response) return ctx;
  const { searchParams } = request.nextUrl;
  const scope = await bookScope(ctx);
  const day = searchParams.get("open");
  if (day !== null) {
    if (!isDateStr(day)) return apiError("INVALID_PARAMETER", { error: "Bitte geben Sie ein Datum an.", parameter: "open" });
    const rows = await openOn(scope, day);
    await recordEvent(ctx, { action: "voucher.exported", summary: `Offene Gutscheine am ${day} als CSV geladen`, meta: { rows: rows.length } });
    return csvFile(`gutscheine-offen-${day}.csv`, [
      ["Gutschein", "Verkauft am", "Verkauft", "Wert", "Offen", "Gültig bis"],
      ...rows.map(({ voucher: v, balance }): CsvValue[] => [short(v.code), dateStrInTz(v.issuedAt!), SOLD_WORDS(v), euro(v.value), euro(balance), v.validUntil]),
      ["Summe", "", "", "", euro(rows.reduce((n, r) => n + r.balance, 0)), ""],
    ]);
  }
  const [from, to] = [searchParams.get("from"), searchParams.get("to")];
  if (!isDateStr(from) || !isDateStr(to) || from > to || daysBetweenStr(from, to) > MAX_DAYS) {
    return apiError("INVALID_PARAMETER", { error: "Bitte wählen Sie Beginn und Ende des Zeitraums." });
  }
  const rows = await movements(scope, from, to);
  await recordEvent(ctx, { action: "voucher.exported", summary: `Gutscheine vom ${from} bis ${to} als CSV geladen`, meta: { rows: rows.length } });
  return csvFile(`gutscheine-${from}-${to}.csv`, [
    ["Nummer", "Datum", "Uhrzeit", "Vorgang", "Betrag", "Rest danach", "Restaurant", "Gutschein", "Verkauft", "Grund", "Stripe-Kennung"],
    ...rows.map(({ entry: e, voucher: v, restaurant, stripeId }): CsvValue[] => [
      e.seq, dateStrInTz(e.createdAt), timeStrInTz(e.createdAt), ENTRY_WORDS[e.kind], euro(e.amount), euro(e.balance), restaurant, short(v.code), SOLD_WORDS(v), e.note, stripeId,
    ]),
  ]);
}
