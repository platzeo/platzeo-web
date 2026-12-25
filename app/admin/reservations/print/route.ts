import { type NextRequest } from "next/server";
import { and, asc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import { getShiftsForDate, minutesToTime, shiftWindow, timeToMinutes } from "@/lib/availability";
import { db } from "@/lib/db";
import { guests, reservations, shifts, tables } from "@/lib/db/schema";
import { isDateStr, minuteOfDayInTz, todayStr } from "@/lib/dates";
import { isSharedGuestEmail } from "@/lib/guest-placeholder";
import { LEFT_OVER } from "@/lib/guests/merge";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { escapeHtml } from "@/lib/security";
import { reservationTableIds } from "@/lib/table-state";

/**
 * GET /admin/reservations/print?date=YYYY-MM-DD[&service=<id>|all]
 *
 * The day sheet: the reservations of a service in the order they come, black
 * on white, with room to write. For today it opens with the service that is
 * running or comes next, for any other day with the whole day.
 *
 * A route handler and not a page, so nothing of the admin is around it, as
 * for the loyalty card (app/admin/loyalty/cards/[id]/print). It carries
 * phone numbers and notes: only for who may see every day and the guests.
 */
export async function GET(request: NextRequest) {
  const overview = await loadAccessOverview();
  if (!overview) return message(401, "Bitte melden Sie sich an, um den Tagesplan zu drucken.");
  const { restaurant } = overview;
  if (!restaurant || restaurant.locked || restaurant.archived === "closed") {
    return message(403, "Dieses Restaurant ist gerade nicht verfügbar.");
  }
  const may = (p: (typeof overview.permissions)[number]) => overview.permissions.includes(p);
  if (!may("reservations.read") || !may("reservations.read_all") || !may("guests.read")) {
    return message(403, "Für den Tagesplan zum Drucken fehlt Ihnen die Berechtigung.");
  }

  const params = request.nextUrl.searchParams;
  const asked = params.get("date");
  const date = isDateStr(asked) ? asked : todayStr();

  const [allShifts, tableRows, rows] = await Promise.all([
    db.select().from(shifts).where(eq(shifts.restaurantId, restaurant.id)),
    db.select({ id: tables.id, name: tables.name }).from(tables).where(eq(tables.restaurantId, restaurant.id)),
    db
      .select({ r: reservations, g: guests })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .where(
        and(
          eq(reservations.restaurantId, restaurant.id),
          eq(reservations.date, date),
          notInArray(reservations.status, ["cancelled", "no_show"]),
        ),
      )
      .orderBy(asc(reservations.time), asc(reservations.createdAt), asc(reservations.id)),
  ]);

  const services = getShiftsForDate(allShifts, date);
  const wanted = params.get("service");
  const now = minuteOfDayInTz(new Date());
  const service =
    services.find((s) => s.id === wanted) ??
    (wanted === null && date === todayStr() && services.length > 1
      ? services.find((s) => shiftWindow(s).end > now)
      : undefined);
  const window = service && shiftWindow(service);
  const shown = rows.filter(({ r }) => {
    const at = timeToMinutes(r.time);
    return !window || (at >= window.start && at < window.end);
  });

  const guestIds = [...new Set(shown.filter(({ g }) => !isSharedGuestEmail(g.email)).map(({ g }) => g.id))];
  const visits = new Map(
    guestIds.length
      ? (
          await db
            .select({ id: reservations.guestId, n: sql<number>`count(*)::int` })
            .from(reservations)
            .where(
              and(
                eq(reservations.restaurantId, restaurant.id),
                inArray(reservations.guestId, guestIds),
                eq(reservations.status, "completed"),
                lt(reservations.date, date),
              ),
            )
            .groupBy(reservations.guestId)
        ).map((v) => [v.id, v.n])
      : [],
  );

  const tableName = new Map(tableRows.map((t) => [t.id, t.name]));
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const persons = shown.reduce((sum, { r }) => sum + r.partySize, 0);
  const span = (s: (typeof services)[number]) => `${s.startTime.slice(0, 5)}–${minutesToTime(shiftWindow(s).end % 1440)}`;
  const link = (id: string, label: string, current: boolean) =>
    `<a href="?date=${date}&amp;service=${id}"${current ? ' aria-current="page"' : ""}>${escapeHtml(label)}</a>`;

  const body = shown
    .map(({ r, g }) => {
      const shared = isSharedGuestEmail(g.email);
      const notes = [
        ...(shared || !g.allergies ? [] : [`Allergien: ${g.allergies}`]),
        ...(!shared && g.vip ? ["VIP"] : []),
        r.occasion,
        r.notes,
        ...(r.customFields ?? []).filter((f) => f.value).map((f) => `${f.label}: ${f.value}`),
        // Contact data that a merge left over is of no use at the door.
        ...(shared ? [] : (g.notes ?? "").split("\n").filter((line) => !LEFT_OVER.test(line))),
      ].filter(Boolean);
      const names = reservationTableIds(r).map((id) => tableName.get(id)).filter(Boolean);
      return `<tr>
<td class="b">${r.time.slice(0, 5)}${r.offeredUntil ? "<small>Angebot</small>" : r.status === "pending" ? "<small>Anfrage</small>" : ""}</td>
<td class="b n">${r.partySize}</td>
<td class="b">${escapeHtml(names.join(" + "))}</td>
<td>${escapeHtml(`${g.firstName} ${g.lastName}`.trim())}</td>
<td class="t">${escapeHtml(g.phone ?? "")}</td>
<td class="o">${notes.map((n) => escapeHtml(String(n)).replace(/\n/g, "<br>")).join("<br>")}</td>
<td class="n">${visits.get(g.id) ?? ""}</td>
<td></td>
</tr>`;
    })
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Tagesplan ${date} ${escapeHtml(restaurant.name)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; padding: 24px 16px; max-width: 210mm; background: #fff; color: #000; font: 9pt/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 20px; margin-bottom: 24px; font-size: 14px; }
  .tools a { display: inline-flex; align-items: center; min-height: 44px; color: #000; text-underline-offset: 4px; }
  .tools a:not([aria-current]) { text-decoration: none; color: #444; }
  .tools button { margin-left: auto; min-height: 44px; padding: 0 24px; border: 0; border-radius: 6px; background: #14422b; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0 16px; margin-bottom: 3mm; }
  h1 { margin: 0; font-size: 14pt; }
  header p { margin: 0; font-size: 10pt; }
  .sheet { overflow-x: auto; }
  table { width: 100%; min-width: 640px; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  th { text-align: left; font-size: 8pt; font-weight: 600; padding: 0 1.5mm 1mm; border-bottom: 1pt solid #000; }
  td { height: 7.4mm; padding: 1mm 1.5mm; vertical-align: top; border-bottom: .5pt solid #888; overflow-wrap: anywhere; }
  tr { break-inside: avoid; }
  .b { font-weight: 700; font-size: 10pt; }
  .b small { display: block; font-size: 7.5pt; font-weight: 400; }
  .n { text-align: right; padding-right: 3mm; }
  .t { font-variant-numeric: tabular-nums; }
  .o { font-size: 8.5pt; }
  @media print { body { padding: 0; max-width: none; } .tools { display: none; } .sheet { overflow: visible; } table { min-width: 0; } }
</style>
</head>
<body>
<nav class="tools" aria-label="Auswahl">
${services.length > 0 ? link("all", "Ganzer Tag", !service) : ""}
${services.map((s) => link(s.id, `${s.name} ${span(s)}`, s.id === service?.id)).join("\n")}
<button type="button" onclick="window.print()">Drucken</button>
</nav>
<header>
<h1>${escapeHtml(day)}${service ? `, ${escapeHtml(service.name)}` : ""}</h1>
<p>${escapeHtml(restaurant.name)}, ${shown.length} ${shown.length === 1 ? "Reservierung" : "Reservierungen"}, ${persons} ${persons === 1 ? "Person" : "Personen"}</p>
</header>
${
  shown.length === 0
    ? "<p>Keine Reservierungen</p>"
    : `<div class="sheet"><table>
<colgroup><col style="width:7%"><col style="width:6.5%"><col style="width:9%"><col style="width:17%"><col style="width:15%"><col style="width:22%"><col style="width:8%"><col></colgroup>
<thead><tr><th>Zeit</th><th class="n">Pers.</th><th>Tisch</th><th>Name</th><th>Telefon</th><th>Notizen</th><th class="n" title="Frühere Besuche">Besuche</th><th></th></tr></thead>
<tbody>
${body}
</tbody></table></div>`
}
</body>
</html>`;
  return page(200, html);
}

const page = (status: number, html: string) =>
  new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });

const message = (status: number, text: string) =>
  page(
    status,
    `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tagesplan</title></head><body style="font:16px/1.5 system-ui,sans-serif;padding:32px"><p>${escapeHtml(text)}</p><p><a href="/admin/reservations">Zu den Reservierungen</a></p></body></html>`,
  );
