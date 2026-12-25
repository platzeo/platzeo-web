import { type NextRequest } from "next/server";
import { and, asc, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { eventSignups, events } from "@/lib/db/schema";
import { isUuid } from "@/lib/api-errors";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { paymentBriefs } from "@/lib/payments/summary";
import { paymentWords } from "@/lib/payments/words";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { escapeHtml } from "@/lib/security";

/**
 * GET /admin/events/<id>/print: the list for the door, by last name, with
 * what is paid and a box to tick. Black on white like the day sheet
 * (app/admin/reservations/print), and set smaller the longer it is, so that
 * an evening fits on one page.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const overview = await loadAccessOverview();
  if (!overview) return message(401, "Bitte melden Sie sich an, um die Liste zu drucken.");
  const { restaurant } = overview;
  if (!restaurant || restaurant.locked || restaurant.archived === "closed") {
    return message(403, "Dieses Restaurant ist gerade nicht verfügbar.");
  }
  if (!overview.permissions.includes("events.signups.read")) return message(403, "Für diese Liste fehlt Ihnen die Berechtigung.");
  const { id } = await params;
  const [event] = isUuid(id)
    ? await db.select().from(events).where(and(eq(events.id, id), eq(events.restaurantId, restaurant.id)))
    : [];
  if (!event) return message(404, "Diese Veranstaltung gibt es nicht mehr.");

  const all = await db
    .select()
    .from(eventSignups)
    .where(and(eq(eventSignups.eventId, event.id), ne(eventSignups.status, "cancelled")))
    .orderBy(asc(eventSignups.lastName), asc(eventSignups.firstName));
  // Whoever is still paying may not come.
  const signups = all.filter((s) => s.waitingFor !== "payment");
  const payments = await paymentBriefs(signups.map((s) => s.id), "signup");
  const priced = event.signupPriceCents !== null && event.signupPriceCents > 0;
  const persons = signups.reduce((sum, s) => sum + s.partySize, 0);
  const when = event.startsAt.toLocaleString("de-DE", {
    timeZone: DEFAULT_TIMEZONE, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  // 297 mm less margins and head, over the rows; two columns from 45 on.
  const columns = signups.length > 45 ? 2 : 1;
  const perColumn = Math.max(1, Math.ceil(signups.length / columns));
  const height = Math.max(4.2, Math.min(9, 238 / perColumn)).toFixed(2);

  const row = (s: (typeof signups)[number]) => {
    const payment = payments.get(s.id);
    const paid = payment ? paymentWords(payment) : priced ? "zahlt vor Ort" : "";
    return `<tr><td class="box"><i>${s.arrivedAt ? "✓" : ""}</i></td><td class="b">${escapeHtml(`${s.lastName}, ${s.firstName}`)}</td><td class="n">${s.partySize}</td><td>${escapeHtml(paid)}</td>${
      columns === 1 ? `<td>${escapeHtml(s.notes ?? "")}</td>` : ""
    }</tr>`;
  };
  const table = (part: typeof signups) =>
    `<table><thead><tr><th></th><th>Name</th><th class="n">Pers.</th><th>Bezahlt</th>${columns === 1 ? "<th>Notiz</th>" : ""}</tr></thead><tbody>${part.map(row).join("\n")}</tbody></table>`;

  return page(
    200,
    `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Gästeliste ${escapeHtml(event.title)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; padding: 24px 16px; max-width: 210mm; background: #fff; color: #000; font: ${columns === 1 ? "9.5pt" : "8pt"}/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .tools { text-align: right; margin-bottom: 24px; }
  .tools button { min-height: 44px; padding: 0 24px; border: 0; border-radius: 6px; background: #14422b; color: #fff; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  header { margin-bottom: 4mm; }
  h1 { margin: 0 0 1mm; font-size: 14pt; overflow-wrap: anywhere; }
  header p { margin: 0; font-size: 10pt; }
  .sheet { display: grid; grid-template-columns: repeat(${columns}, minmax(0, 1fr)); gap: 6mm; align-items: start; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 8pt; font-weight: 600; padding: 0 1.5mm 1mm; border-bottom: 1pt solid #000; }
  td { height: ${height}mm; padding: 0 1.5mm; vertical-align: middle; border-bottom: .5pt solid #888; overflow-wrap: anywhere; }
  tr { break-inside: avoid; }
  .b { font-weight: 700; }
  .n { text-align: right; padding-right: 3mm; }
  .box { width: 7mm; padding: 0; }
  .box i { display: block; width: 3.6mm; height: 3.6mm; border: .8pt solid #000; font: 700 8pt/3.2mm system-ui, sans-serif; text-align: center; }
  @media print { body { padding: 0; max-width: none; } .tools { display: none; } }
</style>
</head>
<body>
<div class="tools"><button type="button" onclick="window.print()">Drucken</button></div>
<header>
<h1>${escapeHtml(event.title)}</h1>
<p>${escapeHtml(when)} Uhr, ${escapeHtml(restaurant.name)}, ${persons} ${persons === 1 ? "Person" : "Personen"}</p>
</header>
${signups.length === 0 ? "<p>Keine Anmeldungen</p>" : `<div class="sheet">${columns === 1 ? table(signups) : table(signups.slice(0, perColumn)) + table(signups.slice(perColumn))}</div>`}
</body>
</html>`,
  );
}

const page = (status: number, html: string) =>
  new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
  });

const message = (status: number, text: string) =>
  page(
    status,
    `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gästeliste</title></head><body style="font:16px/1.5 system-ui,sans-serif;padding:32px"><p>${escapeHtml(text)}</p><p><a href="/admin/events">Zu den Veranstaltungen</a></p></body></html>`,
  );
