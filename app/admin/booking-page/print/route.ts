import QRCode from "qrcode";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { DEFAULT_PRIMARY_COLOR, isValidHex, primaryFillColors } from "@/lib/booking-styling";
import { guestOrigin } from "@/lib/custom-domain/active";
import { getGuestProgram } from "@/lib/loyalty/public";
import { loadAccessOverview } from "@/lib/permissions/overview";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { escapeHtml } from "@/lib/security";

/**
 * GET /admin/booking-page/print
 *
 * A card for the table: A4, folded once across the middle, the same on both
 * sides. The upper half stands on its head, so both sides are upright once
 * the card is folded. The QR codes lead to the booking page and, while guests
 * can sign up for it, to the loyalty programme.
 *
 * A route handler and not a page, so nothing of the admin is around it, as
 * for the loyalty card (app/admin/loyalty/cards/[id]/print).
 */
const TEXTS = {
  de: { book: "Tisch reservieren", loyalty: "Treuekarte holen" },
  en: { book: "Book a table", loyalty: "Get your loyalty card" },
};

export async function GET() {
  const overview = await loadAccessOverview();
  if (!overview) return message(401, "Bitte melden Sie sich an, um den Tischaufsteller zu drucken.");
  const { restaurant } = overview;
  if (!restaurant || restaurant.locked || restaurant.archived === "closed") {
    return message(403, "Dieses Restaurant ist gerade nicht verfügbar.");
  }
  if (!overview.permissions.includes("settings.read")) {
    return message(403, "Für den Tischaufsteller fehlt Ihnen die Berechtigung.");
  }
  const [row] = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      logoUrl: restaurants.logoUrl,
      primaryColor: restaurants.primaryColor,
      bookingLanguage: restaurants.bookingLanguage,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurant.id))
    .limit(1);
  if (!row) return message(404, "Dieses Restaurant gibt es nicht (mehr).");

  const [origin, program] = await Promise.all([guestOrigin(row.slug), getGuestProgram(row.id)]);
  const t = TEXTS[row.bookingLanguage === "en" ? "en" : "de"];
  const codes = [{ label: t.book, url: origin }];
  if (program?.running && program.program.signupPublic) codes.push({ label: t.loyalty, url: `${origin}/loyalty` });
  const drawn = await Promise.all(
    codes.map(async ({ label, url }) => ({
      label,
      address: url.replace(/^https?:\/\//, ""),
      svg: await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 0 }),
    })),
  );
  const color = primaryFillColors(isValidHex(row.primaryColor) ? row.primaryColor : DEFAULT_PRIMARY_COLOR);
  const logo = restaurantImagePath(row.logoUrl, row.id);

  const side = `
    <div class="top">
      ${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="">` : ""}
      <h1>${escapeHtml(row.name)}</h1>
    </div>
    <div class="codes">
      ${drawn.map((c) => `<div class="code"><div class="qr">${c.svg}</div><p>${c.label}</p></div>`).join("")}
    </div>
    <p class="band">${escapeHtml(drawn[0].address)}</p>`;

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Tischaufsteller ${escapeHtml(row.name)}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #e8ecef; color: #1a1a1a; }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 20px 24px; font-size: 16px; }
  .tools button { min-height: 44px; padding: 0 24px; border: 0; border-radius: 6px; background: #14422b; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  .tools p { margin: 0; }
  .view { overflow-x: auto; }
  .sheet { width: 210mm; height: 296.5mm; margin: 0 auto 24px; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .side { position: relative; height: 50%; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: space-between; padding: 12mm 15mm 0; text-align: center; }
  .side.back { transform: rotate(180deg); }
  .top { display: flex; align-items: center; justify-content: center; gap: 6mm; max-width: 100%; }
  .logo { max-width: 45mm; max-height: 20mm; object-fit: contain; }
  h1 { margin: 0; font-size: 22pt; line-height: 1.15; overflow-wrap: anywhere; }
  .codes { display: flex; justify-content: center; gap: 24mm; }
  .qr { width: 54mm; height: 54mm; margin: 0 auto; }
  .qr svg { display: block; width: 100%; height: 100%; }
  .code p { margin: 4mm 0 0; font-size: 16pt; font-weight: 700; }
  .band { align-self: stretch; margin: 0 -15mm; padding: 4mm 15mm; background: ${color.fill}; color: ${color.on}; font-size: 13pt; font-weight: 600; overflow-wrap: anywhere; }
  @media print { body { background: #fff; } .tools { display: none; } .view { overflow: visible; } .sheet { margin: 0; } }
</style>
</head>
<body>
<div class="tools">
  <button type="button" onclick="window.print()">Drucken</button>
  <p>A4, ohne Skalierung drucken und einmal quer in der Mitte falten.</p>
</div>
<div class="view"><div class="sheet"><section class="side back" aria-hidden="true">${side}</section><section class="side">${side}</section></div></div>
</body>
</html>`;
  return page(200, html);
}

function page(status: number, html: string): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
  });
}

function message(status: number, text: string): Response {
  return page(
    status,
    `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tischaufsteller</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;padding:32px;color:#1a1a1a;background:#f7f9fb}p{font-size:16px;line-height:1.5;max-width:36rem}a{color:#14422b;font-weight:600}</style>
</head><body><p>${escapeHtml(text)}</p><p><a href="/admin/booking-page">Zur Buchungsseite</a></p></body></html>`,
  );
}
