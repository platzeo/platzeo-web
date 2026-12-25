import { type NextRequest } from "next/server";
import { dateStrInTz, todayStr } from "@/lib/dates";
import { paymentsConfigured } from "@/lib/payments/config";
import { formatCents } from "@/lib/payments/guarantee";
import { monthBounds, shareOfMonth } from "@/lib/payments/ledger";
import { ledgerAccess } from "@/lib/payments/ledger-access";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { escapeHtml as h } from "@/lib/security";

/**
 * GET /admin/payments/statement?month=2026-12
 *
 * What Platzeo kept of the guests' payments in a month, to print or to save
 * as a PDF for the tax adviser. A route handler, so nothing of the admin is
 * around it (as app/admin/reservations/print).
 */
export async function GET(request: NextRequest) {
  const overview = await loadAccessOverview();
  if (!overview) return page(401, "<p>Bitte melden Sie sich an.</p>");
  const { restaurant, via } = overview;
  if (!paymentsConfigured() || !restaurant || restaurant.locked || restaurant.archived === "closed" || !via || !overview.permissions.includes("payments.read")) {
    return page(403, "<p>Für diese Aufstellung fehlt Ihnen die Berechtigung.</p>");
  }
  const asked = request.nextUrl.searchParams.get("month") ?? "";
  const month = monthBounds(asked) ? asked : todayStr().slice(0, 7);
  const access = await ledgerAccess({ via, restaurantId: restaurant.id });
  const rows = access ? await shareOfMonth(access.scope, month) : [];
  const name = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
  const euro = (cents: number) => h(formatCents(cents, "de"));
  const day = (at: Date) => dateStrInTz(at).split("-").reverse().join(".");
  const sum = rows.reduce((total, r) => total + r.fee, 0);

  return page(
    200,
    `<div class="tools"><button type="button" onclick="window.print()">Drucken</button></div>
<h1>Platzeo-Gebühr für Zahlungen von Gästen, ${h(name)}</h1>
<p>${h(restaurant.name)}</p>
<p>1,5 % je Zahlung, von Stripe bei der Zahlung einbehalten. Bei Erstattungen kommt der Anteil zurück, er steht im Monat der Erstattung. Aufstellung, keine Rechnung.</p>
${
  rows.length === 0
    ? "<p>In diesem Monat gab es keine Zahlungen.</p>"
    : `<table>
<thead><tr><th>Datum</th><th>Zahlung</th>${access?.severalRestaurants ? "<th>Restaurant</th>" : ""}<th class="n">Betrag</th><th class="n">Gebühr</th></tr></thead>
<tbody>
${rows
  .map(
    (r) =>
      `<tr><td class="d">${day(r.at)}</td><td>${h(r.what)}<span class="id">${h(r.stripeId)}</span></td>${access?.severalRestaurants ? `<td>${h(r.restaurant ?? "")}</td>` : ""}<td class="n">${r.amount === null ? "" : euro(r.amount)}</td><td class="n">${euro(r.fee)}</td></tr>`,
  )
  .join("\n")}
</tbody>
<tfoot><tr><td colspan="${access?.severalRestaurants ? 4 : 3}">Summe</td><td class="n">${euro(sum)}</td></tr></tfoot>
</table>`
}`,
    `Platzeo-Gebühr ${month}`,
  );
}

const page = (status: number, body: string, title = "Aufstellung") =>
  new Response(
    `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${h(title)}</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; padding: 24px 16px; max-width: 210mm; background: #fff; color: #000; font: 10pt/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .tools { display: flex; justify-content: flex-end; margin-bottom: 24px; }
  .tools button { min-height: 44px; padding: 0 24px; border: 0; border-radius: 6px; background: #14422b; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  h1 { margin: 0 0 4mm; font-size: 14pt; }
  p { margin: 0 0 3mm; }
  table { width: 100%; border-collapse: collapse; margin-top: 6mm; }
  thead { display: table-header-group; }
  th { text-align: left; font-size: 8.5pt; padding: 0 2mm 1mm 0; border-bottom: 1pt solid #000; }
  td { padding: 1.5mm 2mm 1.5mm 0; border-bottom: .5pt solid #bbb; vertical-align: top; }
  tfoot td { font-weight: 700; border-bottom: 0; }
  tr { break-inside: avoid; }
  .n { text-align: right; padding-right: 0; padding-left: 3mm; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .d { white-space: nowrap; }
  .id { display: block; font-size: 8pt; overflow-wrap: anywhere; }
  @media print { body { padding: 0; max-width: none; } .tools { display: none; } }
</style>
</head>
<body>
${body}
</body>
</html>`,
    {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
    },
  );
