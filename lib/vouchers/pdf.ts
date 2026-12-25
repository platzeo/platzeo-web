/**
 * The voucher as a sheet of A4, to print, fold once and give away. On the
 * right half is the front with the restaurant, the value and the greeting,
 * on the left half the back with the code: folded, the print is outside.
 *
 * Drawn as lines and letters, the code too, so any printer gets it sharp.
 * Nothing is filled with colour: in grey it says the same.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { mailAccentColor } from "@/lib/email/brand";
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { appBaseUrl } from "@/lib/security";
import { showCode } from "./code";
import { voucherTerms } from "./rules";

export type VoucherSheet = {
  restaurant: { id: string; name: string; logoUrl: string | null; primaryColor: string | null; fontFamily: string | null };
  /** Address, phone, website: what is there. */
  where: string[];
  /** Other restaurants it counts in. */
  alsoIn: string[];
  code: string;
  value: number;
  recipientName: string;
  message: string;
  validUntil: string;
  lang: PaymentLang;
};

/** What the square code holds: the page of the admin that redeems it. A phone's own camera opens it. */
export const redeemAddress = (code: string): string => `${appBaseUrl()}/admin/vouchers?code=${showCode(code)}`;

const PAGE = { width: 841.89, height: 595.28 };
const HALF = PAGE.width / 2;
const MARGIN = 48;
const WIDTH = HALF - 2 * MARGIN;
const INK = "#1c1b1a";
const QUIET = "#5c5a57";

const FONT_DIR = "components/booking/fonts";
/** Each font is two files: the letters most names need, and the rest of the Latin ones. */
const FONTS: Record<string, string> = {
  "DM Sans": `${FONT_DIR}/dm-sans`,
  Lora: `${FONT_DIR}/lora`,
  "Playfair Display": `${FONT_DIR}/playfair-display`,
  "Space Grotesk": `${FONT_DIR}/space-grotesk`,
  Inter: "public/fonts/inter",
};

type Doc = InstanceType<typeof PDFDocument>;
type Face = "head" | "text";
/** The parsed font behind a name, which the types of the library leave out. */
const has = (doc: Doc, font: string, point: number): boolean =>
  (doc.font(font) as unknown as { _font: { font: { hasGlyphForCodePoint(point: number): boolean } } })._font.font.hasGlyphForCodePoint(point);

/** A text in pieces of one font file each. A sign no font has (an emoji) is left out. */
function pieces(doc: Doc, face: Face, text: string): { font: string; text: string }[] {
  const out: { font: string; text: string }[] = [];
  for (const sign of text) {
    const point = sign.codePointAt(0)!;
    const font = [face, `${face}-ext`].find((name) => has(doc, name, point));
    if (!font) continue;
    const last = out.at(-1);
    if (last && (last.font === font || sign === " ")) last.text += sign;
    else out.push({ font, text: sign });
  }
  return out;
}

type Style = { face: Face; size: number; color: string; bold?: boolean; spacing?: number };

const widthOf = (doc: Doc, text: string, { face, size, spacing = 0 }: Style): number =>
  pieces(doc, face, text).reduce((sum, p) => sum + doc.font(p.font).fontSize(size).widthOfString(p.text) + spacing * [...p.text].length, 0);

/** Lines that fit, broken between words, and inside one that is longer than a line. */
function wrap(doc: Doc, text: string, style: Style, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (widthOf(doc, longer, style) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const sign of word) {
        if (widthOf(doc, line + sign, style) > width) {
          lines.push(line);
          line = "";
        }
        line += sign;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Centred in the half that starts at `left`. Answers where the next text can begin. */
function write(doc: Doc, text: string, left: number, top: number, style: Style, { lines = 3, leading = 1.35 } = {}): number {
  const all = wrap(doc, text, style, WIDTH);
  const shown = all.slice(0, lines);
  if (all.length > lines) shown[lines - 1] = `${shown[lines - 1]}…`;
  let y = top;
  for (const line of shown) {
    let x = left + MARGIN + (WIDTH - widthOf(doc, line, style)) / 2;
    for (const p of pieces(doc, style.face, line)) {
      doc.font(p.font).fontSize(style.size).fillColor(style.color).strokeColor(style.color).lineWidth(style.size * 0.022);
      doc.text(p.text, x, y, { lineBreak: false, characterSpacing: style.spacing ?? 0, fill: true, stroke: style.bold ?? false, baseline: "top" });
      x += doc.widthOfString(p.text) + (style.spacing ?? 0) * [...p.text].length;
    }
    y += style.size * leading;
  }
  return y;
}

/** The logo as a PNG, on white. Null: none, or it cannot be read. */
async function logoOf({ id, logoUrl }: VoucherSheet["restaurant"]): Promise<{ png: Buffer; width: number; height: number } | null> {
  const path = restaurantImagePath((logoUrl ?? "").trim(), id)?.split("?")[0];
  if (!path || path.includes("..")) return null;
  try {
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(await readFile(join(process.cwd(), "public", path)), { density: 300 })
      .resize({ width: 900, height: 450, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .png()
      .toBuffer({ resolveWithObject: true });
    const scale = Math.min(170 / info.width, 84 / info.height);
    return { png: data, width: info.width * scale, height: info.height * scale };
  } catch (err) {
    console.error("[vouchers] a logo could not be read:", err instanceof Error ? err.message : err);
    return null;
  }
}

function drawCode(doc: Doc, text: string, left: number, top: number, size: number) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const cell = size / modules.size;
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      // A hair wider, or some printers leave white lines between them.
      if (modules.get(row, col)) doc.rect(left + col * cell, top + row * cell, cell + 0.15, cell + 0.15);
    }
  }
  doc.fill("#000000");
}

export async function voucherPdf(sheet: VoucherSheet): Promise<Buffer> {
  const { restaurant, lang } = sheet;
  const en = lang === "en";
  const accent = mailAccentColor(restaurant.primaryColor) ?? INK;
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 0,
    font: "",
    info: { Title: `${en ? "Voucher" : "Gutschein"} ${restaurant.name}`, Creator: "platzeo" },
    lang,
  } as ConstructorParameters<typeof PDFDocument>[0]);
  const parts: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
  });
  const files = (name: string) => join(process.cwd(), FONTS[name] ?? FONTS.Inter);
  const head = files(restaurant.fontFamily ?? "Inter");
  for (const [face, file] of [["head", head], ["text", files("Inter")]] as const) {
    doc.registerFont(face, `${file}-latin.woff2`);
    doc.registerFont(`${face}-ext`, `${file}-latin-ext.woff2`);
  }

  // ── Front ───────────────────────────────────────────────────────
  const front = HALF;
  const logo = await logoOf(restaurant);
  let y = 92;
  if (logo) {
    doc.image(logo.png, front + (HALF - logo.width) / 2, y - 24, { width: logo.width, height: logo.height });
    y += logo.height - 6;
  }
  y = write(doc, restaurant.name, front, y, { face: "head", size: logo ? 15 : 24, color: INK, bold: true }, { lines: 2 });
  y = write(doc, en ? "Voucher" : "Gutschein", front, y + 34, { face: "head", size: 20, color: QUIET });
  y = write(doc, formatCents(sheet.value, lang), front, y + 2, { face: "head", size: 62, color: accent, bold: true }, { leading: 1.25 });
  if (sheet.recipientName || sheet.message) {
    y += 14;
    doc.moveTo(front + HALF / 2 - 22, y).lineTo(front + HALF / 2 + 22, y).lineWidth(1.2).stroke(accent);
    y += 18;
  }
  if (sheet.recipientName) y = write(doc, `${en ? "For" : "Für"} ${sheet.recipientName}`, front, y, { face: "head", size: 17, color: INK, bold: true }, { lines: 2 });
  if (sheet.message) write(doc, sheet.message, front, y + 6, { face: "text", size: 11.5, color: INK }, { lines: 9, leading: 1.5 });

  // ── Back ────────────────────────────────────────────────────────
  const square = 150;
  drawCode(doc, redeemAddress(sheet.code), (HALF - square) / 2, 92, square);
  y = write(doc, showCode(sheet.code), 0, 92 + square + 18, { face: "text", size: 19, color: INK, bold: true, spacing: 1 });
  y = write(doc, voucherTerms(sheet.validUntil, lang), 0, y + 10, { face: "text", size: 10.5, color: INK });
  y = write(doc, restaurant.name, 0, y + 26, { face: "text", size: 10.5, color: INK, bold: true }, { lines: 2 });
  for (const line of sheet.where) y = write(doc, line, 0, y, { face: "text", size: 10, color: QUIET }, { lines: 2 });
  if (sheet.alsoIn.length > 0) {
    write(doc, `${en ? "Also valid at" : "Gilt auch in"}: ${sheet.alsoIn.join(", ")}`, 0, y + 10, { face: "text", size: 9, color: QUIET }, { lines: 4 });
  }

  // Where to fold.
  for (const [from, to] of [[0, 14], [PAGE.height - 14, PAGE.height]]) doc.moveTo(HALF, from).lineTo(HALF, to);
  doc.lineWidth(0.5).stroke("#b5b3b0");

  doc.end();
  return done;
}
