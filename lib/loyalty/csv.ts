/**
 * The card list as a file for a spreadsheet.
 *
 * Names, phone numbers and notes come from guests (the public sign-up form
 * takes any text), so every cell is treated as hostile: a cell that a
 * spreadsheet would read as a formula is turned into text. The file is
 * written the way German Excel opens it by double click: UTF-8 with a byte
 * order mark, semicolons, CRLF.
 */

/** Characters that make Excel, LibreOffice and Google Sheets evaluate a cell. */
const FORMULA_START = /^[=+\-@\t\r\n]/;

/**
 * A cell that starts with a formula character gets an apostrophe in front,
 * which every common spreadsheet reads as "this is text". Leading blanks do
 * not hide the character: Excel skips them when it decides. Numbers the app
 * writes itself are passed as numbers and stay untouched.
 */
export function neutraliseCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = String(value);
  if (FORMULA_START.test(text) || FORMULA_START.test(text.trimStart())) return `'${text}`;
  return text;
}

/** Quote one cell: always quoted, quotes doubled, line breaks kept inside the quotes. */
export function csvCell(value: unknown): string {
  return `"${neutraliseCsvCell(value).replace(/"/g, '""')}"`;
}

export const CSV_SEPARATOR = ";";
export const CSV_BOM = "﻿";

/** Rows to one CSV document (with BOM). The first row is the header. */
export function buildCsv(rows: readonly (readonly unknown[])[]): string {
  return CSV_BOM + rows.map((row) => row.map(csvCell).join(CSV_SEPARATOR)).join("\r\n") + "\r\n";
}

export interface CardCsvRow {
  cardNumber: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  /** The status as shown in the list (a card past its date is "expired"). */
  status: "active" | "blocked" | "expired";
  balance: number;
  redeemedCount: number;
  issuedAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  adminNotes: string | null;
}

const STATUS_LABEL: Record<CardCsvRow["status"], string> = {
  active: "Aktiv",
  blocked: "Gesperrt",
  expired: "Abgelaufen",
};

/**
 * The card list for a download. `unit` names the balance column ("Stempel",
 * "Seemeilen"), `formatDay` turns an ISO instant into the restaurant's
 * calendar day.
 */
export function buildCardsCsv(
  cards: readonly CardCsvRow[],
  opts: { unit: string; formatDay: (iso: string) => string },
): string {
  const day = (iso: string | null) => (iso ? opts.formatDay(iso) : "");
  const header = [
    "Kartennummer",
    "Vorname",
    "Nachname",
    "E-Mail",
    "Telefon",
    "Status",
    opts.unit,
    "Eingelöst",
    "Ausgegeben am",
    "Zuletzt genutzt am",
    "Gültig bis",
    "Interne Notiz",
  ];
  const rows = cards.map((c) => [
    c.cardNumber,
    c.firstName,
    c.lastName,
    c.email ?? "",
    c.phone ?? "",
    STATUS_LABEL[c.status],
    c.balance,
    c.redeemedCount,
    day(c.issuedAt),
    day(c.lastUsedAt),
    day(c.expiresAt),
    c.adminNotes ?? "",
  ]);
  return buildCsv([header, ...rows]);
}
