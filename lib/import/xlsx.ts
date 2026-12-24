/**
 * The first sheet of an Excel file (.xlsx) as rows of text. Only what an
 * import needs: shared strings, inline strings, numbers, and dates and times
 * as their cell format shows them. An .xlsx is a ZIP archive with XML files,
 * and node:zlib reads both, so there is no library behind this.
 *
 * Dates come back as "2026-12-24", "19:30" or "2026-12-24 19:30".
 */
import { inflateRawSync } from "node:zlib";
import { addDaysStr } from "@/lib/dates";

/** An archive that unpacks to more than this is refused. */
const MAX_UNPACKED = 120 * 1024 * 1024;

export class UnreadableFile extends Error {
  /** `line`: where the file is broken, as the person counts it. */
  constructor(message: string, readonly line?: number) {
    super(message);
  }
}

/** Finds the files of the archive; each is unpacked when it is asked for. */
function openZip(buf: Buffer): (name: string) => string | null {
  let end = buf.length - 22;
  const lowest = Math.max(0, end - 65_535);
  while (end >= lowest && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < lowest) throw new UnreadableFile("no zip directory");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = new Map<string, { method: number; packed: number; offset: number }>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new UnreadableFile("broken zip directory");
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    entries.set(name.replace(/^\//, ""), {
      method: buf.readUInt16LE(at + 10),
      packed: buf.readUInt32LE(at + 20),
      offset: buf.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  let budget = MAX_UNPACKED;
  return (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    const start = entry.offset + 30 + buf.readUInt16LE(entry.offset + 26) + buf.readUInt16LE(entry.offset + 28);
    const packed = buf.subarray(start, start + entry.packed);
    const raw = entry.method === 8 ? inflateRawSync(packed, { maxOutputLength: Math.max(1, budget) }) : packed;
    budget -= raw.length;
    return raw.toString("utf8");
  };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
  });
}

/** All text of a string item, without the phonetic hints (rPh). */
function textOf(xml: string): string {
  let out = "";
  for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
    out += unescapeXml(m[1]);
  }
  return out;
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

type DateKind = "date" | "time" | "datetime";

/** Is a number format a date, a time or both? null: a plain number. */
function dateKind(id: number, code: string | undefined): DateKind | null {
  if (code === undefined) {
    if ((id >= 14 && id <= 17) || (id >= 27 && id <= 31) || id === 36) return "date";
    if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return "time";
    return id === 22 ? "datetime" : null;
  }
  // Without quoted text, escaped characters, colours and locales.
  const plain = code.toLowerCase().replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, "").split(";")[0];
  const time = /h|s/.test(plain);
  const day = /[dyj]|t{1,4}(?!\w)/.test(plain) || (/m/.test(plain) && !time);
  if (day && time) return "datetime";
  return day ? "date" : time ? "time" : null;
}

function styleKinds(xml: string | null): (DateKind | null)[] {
  if (!xml) return [];
  const codes = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) {
    codes.set(Number(attribute(m[0], "numFmtId")), unescapeXml(attribute(m[0], "formatCode") ?? ""));
  }
  const cells = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(xml)?.[0] ?? "";
  return [...cells.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attribute(m[0], "numFmtId") ?? 0);
    return dateKind(id, codes.get(id));
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Excel counts days from 1899-12-30 (or 1904-01-01); the fraction is the time. */
function serialText(serial: number, kind: DateKind, from1904: boolean): string {
  const minutes = Math.round(serial * 1440);
  const day = Math.floor(minutes / 1440);
  const clock = `${pad(Math.floor((minutes % 1440) / 60))}:${pad((minutes % 1440) % 60)}`;
  if (kind === "time" && day === 0) return clock;
  const date = addDaysStr(from1904 ? "1904-01-01" : "1899-12-30", day);
  if (kind === "time") return clock;
  return kind === "date" || minutes % 1440 === 0 ? date : `${date} ${clock}`;
}

/** "AB12" → 27 */
function columnIndex(ref: string): number {
  let n = 0;
  for (const c of ref) {
    const code = c.charCodeAt(0) - 64;
    if (code < 1 || code > 26) break;
    n = n * 26 + code;
  }
  return n - 1;
}

/** More columns than any export has; the rest is cut off. */
const MAX_COLUMNS = 300;

/** `numbers`: the columns whose cell is a number and not text. */
export type SheetRow = { cells: string[]; numbers: number[] };

export function readXlsx(bytes: Uint8Array, maxRows: number): SheetRow[] {
  try {
    const file = openZip(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const workbook = file("xl/workbook.xml");
    if (!workbook) throw new UnreadableFile("no workbook");
    const from1904 = /<workbookPr\b[^>]*date1904="(?:1|true)"/.test(workbook);
    // The first sheet as the tabs show them, found through its relation.
    const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]);
    const first = sheets.find((s) => !/state="(?:hidden|veryHidden)"/.test(s)) ?? sheets[0] ?? "";
    const relation = attribute(first, "r:id");
    const target = [...(file("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)]
      .map((m) => m[0])
      .find((r) => attribute(r, "Id") === relation);
    const path = (target && attribute(target, "Target")) || "worksheets/sheet1.xml";
    const sheet = file(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
    if (!sheet) throw new UnreadableFile("no sheet");

    const strings = [...(file("xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) =>
      textOf(m[1] ?? ""),
    );
    const kinds = styleKinds(file("xl/styles.xml"));

    const rows: SheetRow[] = [];
    for (const row of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const at = Number(attribute(row[1], "r") ?? rows.length + 1) - 1;
      if (at >= maxRows) throw new UnreadableFile("too many rows");
      while (rows.length < at) rows.push({ cells: [], numbers: [] });
      const cells: string[] = [];
      const numbers: number[] = [];
      for (const cell of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attribute(cell[1], "r");
        const column = ref ? columnIndex(ref) : cells.length;
        if (column < 0 || column >= MAX_COLUMNS) continue;
        const inner = cell[2] ?? "";
        const type = attribute(cell[1], "t") ?? "n";
        const value = unescapeXml(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "");
        let text = value;
        if (type === "s") text = strings[Number(value)] ?? "";
        else if (type === "inlineStr") text = textOf(inner);
        else if (type === "b") text = value === "1" ? "Ja" : "Nein";
        else if (type === "e") text = "";
        else if (type === "n" && value !== "") {
          const kind = kinds[Number(attribute(cell[1], "s") ?? 0)] ?? null;
          const number = Number(value);
          if (kind && number >= 0) text = serialText(number, kind, from1904);
          // 4.9176E+11 is how the file stores a long phone number.
          else if (Number.isInteger(number) && Number.isSafeInteger(number)) {
            text = String(number);
            numbers.push(column);
          }
        }
        while (cells.length < column) cells.push("");
        cells[column] = text;
      }
      rows[at] = { cells, numbers };
    }
    return rows;
  } catch (err) {
    if (err instanceof UnreadableFile) throw err;
    throw new UnreadableFile("not an Excel file");
  }
}
