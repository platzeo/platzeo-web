import QRCode from "qrcode";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { isUuid, effectiveCardStatus } from "@/lib/loyalty/card-state";
import { findCardById } from "@/lib/loyalty/staff-view";
import { escapeHtml } from "@/lib/security";
import { DEFAULT_PRIMARY_COLOR, isValidHex, primaryFillColors } from "@/lib/booking-styling";

/**
 * GET /admin/loyalty/cards/[id]/print
 *
 * The printable card: restaurant, reward, card number, holder and QR code on
 * a sheet of its own.
 *
 * This is a route handler and not a page on purpose. A page below /admin is
 * wrapped in the admin layout: it used to return its own <html> inside the
 * admin shell, React threw the card away on hydration (a blank page with the
 * sidebar), and the sidebar would have been printed as well. A handler
 * answers with one complete document and nothing around it.
 *
 * The sheet carries the QR code, which is the card. It therefore needs more
 * than reading the list: the permission to issue cards (whoever hands a card
 * out prints it) or to export them.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Same resolution as the API: the active restaurant, the role in it, and
  // the platform lock.
  const overview = await loadAccessOverview();
  if (!overview) return message(401, "Bitte melden Sie sich an, um die Karte zu drucken.", "/login");
  // A closed restaurant is not a missing permission: say what it is.
  if (overview.restaurant?.locked) {
    return message(403, "Dieses Restaurant ist gesperrt. Bitte wenden Sie sich an den Platzeo-Support.");
  }
  if (overview.restaurant?.archived === "closed") {
    return message(403, "Dieses Restaurant ist archiviert. Wiederherstellen kann es die Inhaberin oder der Inhaber.");
  }
  const allowed =
    overview.restaurant &&
    !overview.restaurant.locked &&
    overview.permissions.includes("loyalty.read") &&
    (overview.permissions.includes("loyalty.cards.issue") || overview.permissions.includes("loyalty.export"));
  if (!allowed || !overview.restaurant) {
    return message(403, "Für die Druckansicht fehlt Ihnen die Berechtigung.");
  }

  const row = isUuid(id) ? await findCardById(overview.restaurant.id, id) : null;
  if (!row) return message(404, "Diese Karte gibt es nicht (mehr).");

  const { card, program, guest } = row;
  const raw = program.primaryColor ?? row.restaurantColor;
  const color = primaryFillColors(isValidHex(raw) ? raw : DEFAULT_PRIMARY_COLOR);
  const qr = await QRCode.toDataURL(card.qrToken, { errorCorrectionLevel: "M", margin: 1, width: 480 });
  const status = effectiveCardStatus(card);
  const holder = `${guest.firstName} ${guest.lastName}`.trim();

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Treuekarte ${escapeHtml(card.cardNumber)}</title>
<style>
  /* A6 landscape in millimetres: Chromium ignores "A6 landscape" and prints
     on the default sheet (Letter or A4). */
  @page { size: 148mm 105mm; margin: 6mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 24px; background: #f1f1ef; color: #1a1a1a; }
  .card {
    width: 85mm; min-height: 55mm; max-width: 100%;
    background: ${color.fill}; color: ${color.on};
    border-radius: 3mm; padding: 5mm;
    display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4mm;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .text { display: flex; flex-direction: column; min-width: 0; }
  .card h1 { font-size: 11pt; margin: 0 0 1mm; font-weight: 700; overflow-wrap: anywhere; }
  .reward { font-size: 9pt; margin: 0; overflow-wrap: anywhere; }
  .holder { font-size: 9pt; margin: auto 0 0; padding-top: 3mm; overflow-wrap: anywhere; }
  .no { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 8.5pt; margin: 1mm 0 0; }
  .qr { background: #fff; padding: 2mm; border-radius: 2mm; align-self: start; }
  .qr img { display: block; width: 30mm; height: 30mm; }
  .tools { margin-top: 20px; font-size: 14px; color: #4a4a4a; max-width: 85mm; }
  .tools button { font: inherit; font-weight: 600; padding: 10px 20px; border: 0; border-radius: 6px; background: #14422b; color: #fff; cursor: pointer; }
  .tools p { margin: 12px 0 0; line-height: 1.5; }
  .warn { margin: 0 0 16px; font-size: 14px; color: #93000a; max-width: 85mm; }
  @media print { body { background: #fff; padding: 0; } .tools, .warn { display: none; } }
</style>
</head>
<body>
${status === "active" ? "" : `<p class="warn">Diese Karte ist ${status === "blocked" ? "gesperrt" : "abgelaufen"} und kann zurzeit nicht verwendet werden.</p>`}
<div class="card">
  <div class="text">
    <h1>${escapeHtml(row.restaurantName)}</h1>
    <p class="reward">${escapeHtml(program.rewardTitle ?? "")}</p>
    <p class="holder">${escapeHtml(holder)}</p>
    <p class="no">${escapeHtml(card.cardNumber)}</p>
  </div>
  <div class="qr"><img src="${qr}" alt="QR-Code der Treuekarte"></div>
</div>
<div class="tools">
  <button type="button" onclick="window.print()">Drucken</button>
  <p>Papierformat A6 quer. Die Karte ist 85 × 55 mm groß, wie eine Scheckkarte.</p>
</div>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function message(status: number, text: string, href?: string): Response {
  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Treuekarte drucken</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;padding:32px;color:#1a1a1a;background:#f7f9fb}p{font-size:16px;line-height:1.5;max-width:36rem}a{color:#14422b;font-weight:600}</style>
</head><body><p>${escapeHtml(text)}</p><p><a href="${href ?? "/admin/loyalty"}">${href ? "Zur Anmeldung" : "Zurück zum Treueprogramm"}</a></p></body></html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
