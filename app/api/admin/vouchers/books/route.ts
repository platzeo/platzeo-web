import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { isDateStr, todayStr } from "@/lib/dates";
import { authorize } from "@/lib/permissions/authorize";
import { bookScope } from "@/lib/vouchers/books";
import { openOn } from "@/lib/vouchers/ledger";

/** GET /api/admin/vouchers/books?date=: what is open on all vouchers together at the end of a day. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("vouchers.manage");
  if (ctx instanceof Response) return ctx;
  const date = request.nextUrl.searchParams.get("date") ?? todayStr();
  if (!isDateStr(date)) return apiError("INVALID_PARAMETER", { error: "Bitte geben Sie ein Datum an.", parameter: "date" });
  const open = await openOn(await bookScope(ctx), date);
  return Response.json({ date, count: open.length, open: open.reduce((n, r) => n + r.balance, 0) }, { headers: { "Cache-Control": "no-store" } });
}
