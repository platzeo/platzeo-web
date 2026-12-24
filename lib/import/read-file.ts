/**
 * An uploaded file as a header and rows of text: CSV in any of the usual
 * separators and encodings, or the first sheet of an Excel file.
 */
import { readXlsx, UnreadableFile } from "./xlsx";
import { columnFields } from "./columns";

export { UnreadableFile };

/** Rows one import takes. */
export const MAX_ROWS = 50_000;

export type Table = {
  header: string[];
  rows: { /** The row as the person sees it in Excel, counted from 1. */ line: number; cells: string[]; /** Columns whose cell was a number in Excel. */ numbers?: number[] }[];
};

const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);

/** UTF-8 and UTF-16 by their mark, UTF-8 when it is valid, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (starts(bytes, 0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (starts(bytes, 0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

type Record_ = Table["rows"][number];

/**
 * CSV with quotes, doubled quotes and line breaks inside quotes.
 *
 * `strict`: a quote that is never closed is refused with its line. It would
 * swallow the rows up to the next quote, and they would be missing without a
 * word. It shows at the end of the text, or when a cell of several lines
 * ends in the middle of another one: `"Weber;1⏎"Schmidt";2`.
 */
export function parseCsv(text: string, separator: string, limit = Infinity, strict = false): Record_[] {
  const out: Record_[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  const neverClosed = () => {
    if (strict) throw new UnreadableFile("open quote", line);
  };
  const endRow = () => {
    cells.push(cell);
    out.push({ line, cells });
    cells = [];
    cell = "";
    line++;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        let after = i + 1;
        while (text[after] === " ") after++;
        const ends = after >= text.length || [separator, "\n", "\r"].includes(text[after]);
        if (!ends && /[\r\n]/.test(cell)) neverClosed();
      }
    } else if (c === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (c === separator) {
      cells.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
      if (out.length >= limit) return out;
    } else cell += c;
  }
  if (quoted) neverClosed();
  if (cell !== "" || cells.length > 0) endRow();
  return out;
}

const SEPARATORS = [";", ",", "\t", "|"];

/** The separator that splits the first rows into the same number of columns. */
export function findSeparator(text: string): string {
  let best = ";";
  let bestScore = 0;
  for (const separator of SEPARATORS) {
    const widths = parseCsv(text.slice(0, 200_000), separator, 30)
      .map((r) => r.cells.length)
      .filter((n) => n > 1);
    if (widths.length === 0) continue;
    const counts = new Map<number, number>();
    for (const n of widths) counts.set(n, (counts.get(n) ?? 0) + 1);
    const [width, rows] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const score = rows * 100 + Math.min(width, 99);
    if (score > bestScore) [best, bestScore] = [separator, score];
  }
  return best;
}

/** Our own exports protect a formula with an apostrophe; it is not part of the text. */
const cleanCell = (value: string) =>
  value
    .replace(/^'(?=[=@+-])/, "")
    .replace(/\u0000/g, "")
    .replace(/\u00a0/g, " ")
    .trim();

/**
 * The header is the first row that names columns we know; some exports write
 * a title above it. Without a known name it is the first row with two cells.
 */
function headerAt(rows: Record_[]): number {
  const top = rows.slice(0, 15);
  const known = top.findIndex((r) => columnFields(r.cells).filter(Boolean).length >= 2);
  return known >= 0 ? known : top.findIndex((r) => r.cells.filter(Boolean).length >= 2);
}

export function readTable(bytes: Uint8Array): Table {
  if (bytes.length === 0) throw new UnreadableFile("empty");
  let rows: Record_[];
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04)) {
    rows = readXlsx(bytes, MAX_ROWS + 20).map((r, i) => ({ line: i + 1, ...r }));
  } else {
    // The old Excel format (.xls), PDF: nothing here reads those.
    if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0) || starts(bytes, 0x25, 0x50, 0x44, 0x46)) {
      throw new UnreadableFile("unknown format");
    }
    let text = decodeText(bytes);
    // "sep=;" is a hint for Excel in the first line.
    const hint = /^\uFEFF?sep=(.)\r?\n/i.exec(text);
    if (hint) text = text.slice(hint[0].length);
    text = text.replace(/^\uFEFF/, "");
    const separator = hint?.[1] ?? findSeparator(text);
    const offset = hint ? 1 : 0;
    try {
      rows = parseCsv(text, separator, MAX_ROWS + 21, true).map((r) => ({ line: r.line + offset, cells: r.cells }));
    } catch (err) {
      if (err instanceof UnreadableFile && err.line) throw new UnreadableFile(err.message, err.line + offset);
      throw err;
    }
  }
  rows = rows
    .map((r) => ({ ...r, cells: r.cells.map(cleanCell) }))
    .filter((r) => r.cells.some(Boolean));
  const at = headerAt(rows);
  if (at < 0) throw new UnreadableFile("no columns");
  const header = rows[at].cells;
  while (header.length > 0 && !header[header.length - 1]) header.pop();
  const body = rows.slice(at + 1);
  if (body.length === 0) throw new UnreadableFile("no rows");
  if (body.length > MAX_ROWS) throw new UnreadableFile("too many rows");
  return { header, rows: body };
}
