/**
 * The voucher as a sheet of A4, to print, fold once and give away. On the
 * right half is the front with the restaurant, the value and the greeting,
 * on the left half the back with the code: folded, the print is outside.
 *
 * Drawn as lines, the letters and the code too, so any printer gets it
 * sharp. The fonts are the web fonts of the booking page, which the library
 * can read but not embed; so that the text can be searched and copied, it
 * lies invisible under the drawn one. No area is filled with colour: in grey
 * it says the same.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { mailAccentColor } from "@/lib/email/brand";
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";
import { vatText } from "@/lib/payments/vat";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { appBaseUrl } from "@/lib/security";
import { showCode } from "./code";
import { formatValidUntil, voucherTerms } from "./rules";

export type VoucherSheet = {
  restaurant: { id: string; name: string; logoUrl: string | null; primaryColor: string | null; fontFamily: string | null };
  /** Address, phone, website: what is there. */
  where: string[];
  /** The restaurant that sold it takes none right now, only the others do. */
  closed: boolean;
  /** Other restaurants it counts in. */
  alsoIn: string[];
  /** A part was used: what is left, and the day that was. */
  left: { cents: number; day: string } | null;
  code: string;
  value: number;
  recipientName: string;
  message: string;
  /** The seller charges no VAT, and says so. */
  smallBusiness: boolean;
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
/** Each font is two files: the letters most names need, and the rest of the Latin ones. Inter helps out with what the others lack. */
const FONTS: Record<string, string> = {
  "DM Sans": `${FONT_DIR}/dm-sans`,
  Lora: `${FONT_DIR}/lora`,
  "Playfair Display": `${FONT_DIR}/playfair-display`,
  "Space Grotesk": `${FONT_DIR}/space-grotesk`,
  Inter: "public/fonts/inter",
};

const INTER_PARTS = ["latin", "latin-ext", "cyrillic", "greek", "vietnamese"];

type Doc = InstanceType<typeof PDFDocument>;
type Face = "head" | "text";
/** What is used of a parsed font. */
type Font = {
  unitsPerEm: number;
  ascent: number;
  hasGlyphForCodePoint(point: number): boolean;
  layout(text: string, features: string[]): { glyphs: { path: { toSVG(): string } }[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
};
type Fonts = Record<Face, Font[]>;

const opened = new Map<string, Font>();
/** The library parses them, once each; its types leave that out. */
function parsed(doc: Doc, file: string): Font {
  const known = opened.get(file) ?? (doc.font(join(process.cwd(), file)) as unknown as { _font: { font: Font } })._font.font;
  opened.set(file, known);
  return known;
}

function fontsFor(doc: Doc, name: string | null): Fonts {
  const load = (font: string, parts: string[]): Font[] => parts.map((part) => parsed(doc, `${FONTS[font]}-${part}.woff2`));
  const text = load("Inter", INTER_PARTS);
  return { text, head: name && name !== "Inter" && FONTS[name] ? [...load(name, ["latin", "latin-ext"]), ...text] : text };
}

/** Most lines the name and the greeting take on the sheet. */
const NAME_LINES = 4;
const MESSAGE_LINES = 9;
const NAME: Style = { face: "head", size: 17, color: INK, bold: true };
const MESSAGE: Style = { face: "text", size: 11.5, color: INK };

/** Joiners and the like, which leave nothing to see. */
const UNSEEN = /[\p{Cf}\ufe0e\ufe0f]/gu;

/**
 * Asked before anybody pays: what somebody typed that cannot be printed.
 * `letters`: as they were typed, each once. `long`: too many lines.
 */
export function sheetProblem(words: { recipientName: string; message: string }): { letters: string } | { long: true } | null {
  const fonts = fontsFor(new PDFDocument({ autoFirstPage: false }), null);
  const missing = new Set<string>();
  for (const { segment } of new Intl.Segmenter("de", { granularity: "grapheme" }).segment(`${words.recipientName} ${words.message}`.normalize("NFC"))) {
    const seen = segment.replace(UNSEEN, "").trim();
    if ([...seen].some((sign) => !fonts.text.some((f) => f.hasGlyphForCodePoint(sign.codePointAt(0)!)))) missing.add(segment);
  }
  if (missing.size > 0) return { letters: [...missing].slice(0, 10).join(" ") };
  return wrap(fonts, words.message, MESSAGE, WIDTH).length > MESSAGE_LINES ? { long: true } : null;
}

/** A text in pieces of one font file each. A sign no font has is left out; `sheetProblem` asks before. */
function pieces(fonts: Font[], text: string): { font: Font; text: string }[] {
  const out: { font: Font; text: string }[] = [];
  for (const sign of text) {
    const font = fonts.find((f) => f.hasGlyphForCodePoint(sign.codePointAt(0)!));
    if (!font) continue;
    const last = out.at(-1);
    if (last && (last.font === font || sign === " ")) last.text += sign;
    else out.push({ font, text: sign });
  }
  return out;
}

/** Figures of one height, where a font has others too. */
const FIGURES = ["lnum"];

type Style = { face: Face; size: number; color: string; bold?: boolean; spacing?: number };

const widthOf = (fonts: Fonts, text: string, { face, size, spacing = 0 }: Style): number =>
  pieces(fonts[face], text).reduce(
    (sum, p) => sum + p.font.layout(p.text, FIGURES).positions.reduce((n, at) => n + (at.xAdvance * size) / p.font.unitsPerEm + spacing, 0),
    0,
  );

/** Lines that fit, broken between words, and inside one that is longer than a line. */
function wrap(fonts: Fonts, text: string, style: Style, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (widthOf(fonts, longer, style) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const sign of word) {
        if (widthOf(fonts, line + sign, style) > width) {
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

/** Letters the built-in fonts of a PDF have; only the invisible text needs them. */
const plain = (text: string) => text.normalize("NFD").replace(/([^aouAOU])\u0308|[\u0300-\u0307\u0309-\u036f]/g, "$1").normalize("NFC").replace(/[^\u0020-\u00ff€]/g, "");

/** Writes lines centred in one half of the sheet and answers where the next can begin. `draws` false: only measures. */
const writer =
  (doc: Doc, given: Fonts, draws: () => boolean) =>
  (text: string, left: number, top: number, style: Style, { lines = 3, leading = 1.35 } = {}): number => {
    const { size, color, spacing = 0 } = style;
    // One look for all of it: a font that lacks a letter gives way to Inter.
    const own = given[style.face];
    const fonts = [...text].every((sign) => /\s/.test(sign) || own.slice(0, 2).some((f) => f.hasGlyphForCodePoint(sign.codePointAt(0)!))) ? given : { ...given, [style.face]: given.text };
    const all = wrap(fonts, text, style, WIDTH);
    const shown = all.slice(0, lines);
    if (all.length > lines) shown[lines - 1] = `${shown[lines - 1]}…`;
    let y = top;
    // One line for the letters of all fonts to stand on.
    const [main] = fonts[style.face];
    const base = (main.ascent * size) / main.unitsPerEm;
    for (const line of shown) {
      if (!draws()) {
        y += size * leading;
        continue;
      }
      const width = widthOf(fonts, line, style);
      let x = left + MARGIN + (WIDTH - width) / 2;
      doc.font("Helvetica").fontSize(size).fillOpacity(0).text(plain(line), x, y, { lineBreak: false }).fillOpacity(1);
      for (const { font, text: part } of pieces(fonts[style.face], line)) {
        const scale = size / font.unitsPerEm;
        const { glyphs, positions } = font.layout(part, FIGURES);
        glyphs.forEach((glyph, i) => {
          const at = positions[i];
          const outline = glyph.path.toSVG();
          if (outline) {
            doc.save().translate(x + at.xOffset * scale, y + base - at.yOffset * scale).scale(scale, -scale).path(outline);
            if (style.bold) doc.lineWidth(font.unitsPerEm * 0.022).fillAndStroke(color, color);
            else doc.fill(color);
            doc.restore();
          }
          x += at.xAdvance * scale + spacing;
        });
      }
      y += size * leading;
    }
    return y;
  };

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
    info: { Title: `${en ? "Voucher" : "Gutschein"} ${restaurant.name}`, Creator: "platzeo" },
    lang,
  });
  const parts: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
  });
  const fonts = fontsFor(doc, restaurant.fontFamily);
  let draws = false;
  const write = writer(doc, fonts, () => draws);
  /** In the middle between top and bottom. */
  const centred = (part: (top: number) => number) => {
    draws = false;
    const height = part(0);
    draws = true;
    part((PAGE.height - height) / 2);
  };

  const logo = await logoOf(restaurant);
  centred((top) => {
    const left = HALF;
    let y = top;
    if (logo) {
      if (draws) doc.image(logo.png, left + (HALF - logo.width) / 2, y, { width: logo.width, height: logo.height });
      y += logo.height + 18;
    }
    y = write(restaurant.name, left, y, { face: "head", size: logo ? 15 : 24, color: INK, bold: true }, { lines: 2 });
    y = write(en ? "Voucher" : "Gutschein", left, y + 34, { face: "head", size: 20, color: QUIET });
    y = write(formatCents(sheet.value, lang), left, y + 2, { face: "head", size: 62, color: accent, bold: true }, { leading: 1.25 });
    if (sheet.left) {
      const day = formatValidUntil(sheet.left.day, lang);
      const left = formatCents(sheet.left.cents, lang);
      y = write(en ? `${left} left on ${day}` : `Noch ${left} am ${day}`, HALF, y + 4, { face: "text", size: 11.5, color: INK });
    }
    if (sheet.recipientName || sheet.message) {
      y += 14;
      if (draws) doc.lineWidth(1.2).strokeColor(accent).moveTo(left + HALF / 2 - 22, y).lineTo(left + HALF / 2 + 22, y).stroke();
      y += 18;
    }
    if (sheet.recipientName) y = write(`${en ? "For" : "Für"} ${sheet.recipientName}`, left, y, NAME, { lines: NAME_LINES });
    return sheet.message ? write(sheet.message, left, y + (sheet.recipientName ? 12 : 0), MESSAGE, { lines: MESSAGE_LINES, leading: 1.5 }) : y;
  });

  centred((top) => {
    const square = 150;
    if (draws) drawCode(doc, redeemAddress(sheet.code), (HALF - square) / 2, top, square);
    let y = write(showCode(sheet.code), 0, top + square + 18, { face: "text", size: 19, color: INK, bold: true, spacing: 1 });
    y = write(voucherTerms(sheet.validUntil, lang), 0, y + 10, { face: "text", size: 10.5, color: INK });
    if (sheet.smallBusiness) y = write(vatText(true, lang), 0, y + 4, { face: "text", size: 9, color: QUIET });
    y = write(restaurant.name, 0, y + 26, { face: "text", size: 10.5, color: INK, bold: true }, { lines: 2 });
    for (const line of sheet.where) y = write(line, 0, y, { face: "text", size: 10, color: QUIET }, { lines: 2 });
    if (sheet.alsoIn.length === 0) return y;
    return write(`${sheet.closed ? (en ? "Valid at" : "Gilt in") : en ? "Also valid at" : "Gilt auch in"}: ${sheet.alsoIn.join(", ")}`, 0, y + 10, { face: "text", size: 9, color: QUIET }, { lines: 4 });
  });

  // Where to fold.
  for (const [from, to] of [[0, 14], [PAGE.height - 14, PAGE.height]]) doc.moveTo(HALF, from).lineTo(HALF, to);
  doc.lineWidth(0.5).stroke("#b5b3b0");

  doc.end();
  return done;
}
