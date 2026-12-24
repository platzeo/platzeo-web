/**
 * One row of the file as a guest and a reservation, or why it is left out.
 * Pure: the same rows come out for the check and for the import.
 */
import { z } from "zod";
import { MAX_VISIT_MINUTES } from "@/lib/booking-fields";
import { dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { mappingFor, type ImportField, type ImportKind, type Mapping } from "./columns";
import type { Table } from "./read-file";
import { cleanPhone, isNothing, isYes, parseDate, parseStatus, parseTime, slashOrder, splitName, type SlashOrder } from "./values";

export type RowGuest = {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string;
  notes: string;
  /** When the newsletter consent was given; null: none that can be proven. */
  consentAt: Date | null;
};
export type RowReservation = {
  date: string;
  time: string;
  partySize: number;
  duration: number | null;
  status: "confirmed" | "pending";
  occasion: string | null;
  notes: string | null;
};
export type GoodRow = { line: number; guest: RowGuest; reservation: RowReservation | null };
export type Problem = { line: number; label: string; reason: string };

export type ReadRows = {
  good: GoodRow[];
  problems: Problem[];
  past: number;
  ended: number;
  /** Rows that say yes to the newsletter without a date. */
  consentWithoutDate: number;
  /** A date like 03/04/2027 when nothing in the file says which number is the day. */
  openDate: string | null;
  /** How such dates were read. */
  dateOrder: SlashOrder;
};

const email = z.email().max(254);
export const MAX_NOTES = 5000;

type Cells = (field: ImportField) => string;

class RowProblem extends Error {}
const refuse = (reason: string): never => {
  throw new RowProblem(reason);
};

function readGuest(get: Cells, phoneWasNumber: boolean, kind: ImportKind, optOrder: SlashOrder, now: Date): RowGuest & { undated: boolean } {
  let name = { firstName: get("firstName"), lastName: get("lastName") };
  if (!name.firstName && !name.lastName) name = splitName(get("name"));
  // A single name stands in the first name, as when staff enter a caller.
  if (!name.firstName) name = { firstName: name.lastName, lastName: "" };
  if (!name.firstName) refuse("Der Name fehlt.");
  if (name.firstName.length > 100 || name.lastName.length > 100) refuse("Der Name ist länger als 100 Zeichen.");

  let address: string | null = get("email").toLowerCase().replace(/^mailto:/, "");
  if (isNothing(address) || (address.includes("@") && isPlaceholderEmail(address))) address = null;
  else if (!email.safeParse(address).success) refuse("Die E-Mail-Adresse ist ungültig.");

  const written = get("phone");
  const phone = isNothing(written) ? "" : (cleanPhone(written, phoneWasNumber) ?? refuse("Die Telefonnummer ist ungültig."));
  // Without either the guest could never be found again. A reservation is
  // taken all the same: the party will stand at the door.
  if (!address && !phone && kind === "guests") refuse("E-Mail-Adresse und Telefonnummer fehlen.");

  const wants = isYes(get("newsletter"));
  const given = wants ? parseDate(get("newsletterAt"), optOrder) : null;
  const at = given ? zonedDateTime(given.date, given.time ?? "00:00") : null;
  const consentAt = address && at && at <= now ? at : null;
  return {
    ...name,
    email: address,
    phone,
    notes: get("guestNotes").slice(0, MAX_NOTES),
    consentAt,
    undated: wants && !consentAt,
  };
}

function readReservation(get: Cells, order: SlashOrder): RowReservation | "ended" {
  const status = parseStatus(get("status")) ?? refuse("Der Status ist unbekannt.");
  if (status === "ended") return "ended";
  if (!get("date")) refuse("Das Datum fehlt.");
  const at = parseDate(get("date"), order) ?? refuse("Das Datum ist nicht lesbar.");
  const written = get("time");
  // A time column of a spreadsheet can carry the date as well.
  const time = written ? (parseTime(written) ?? parseDate(written, order)?.time ?? null) : at.time;
  if (!time) refuse(written ? "Die Uhrzeit ist nicht lesbar." : "Die Uhrzeit fehlt.");
  const size = /^(\d{1,4})(?:[.,]0+)?(?:\s*\p{L}+\.?)?$/u.exec(get("partySize"));
  const partySize = Number(size?.[1] ?? 0);
  if (partySize < 1 || partySize > 200) refuse("Die Personenzahl fehlt oder ist ungültig.");
  const minutes = Number(/^\d{1,4}/.exec(get("duration"))?.[0] ?? 0);
  return {
    date: at.date,
    time: time!,
    partySize,
    duration: minutes >= 15 && minutes <= MAX_VISIT_MINUTES ? minutes : null,
    status,
    occasion: get("occasion").slice(0, 100) || null,
    notes: get("reservationNotes").slice(0, MAX_NOTES) || null,
  };
}

/** Who the row is about, for the list of problems. */
function labelOf(get: Cells): string {
  const name = `${get("firstName")} ${get("lastName")}`.trim() || get("name");
  return [name, get("date")].filter(Boolean).join(", ").slice(0, 120);
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/** `asked`: the order of day and month the person chose, for a file that does not say. */
export async function readRows(
  table: Table,
  kind: ImportKind,
  wanted: Mapping,
  now: Date,
  asked: SlashOrder | null = null,
): Promise<ReadRows> {
  const mapping = mappingFor(kind, [], wanted);
  const columns = new Map<ImportField, number[]>();
  mapping.forEach((field, i) => field && columns.set(field, [...(columns.get(field) ?? []), i]));
  const columnValues = function* (field: ImportField) {
    for (const i of columns.get(field) ?? []) for (const row of table.rows) yield row.cells[i] ?? "";
  };
  // One program writes all its dates alike: a column that says nothing
  // follows the other one.
  const visits = slashOrder(columnValues("date"));
  const consents = slashOrder(columnValues("newsletterAt"));
  const order = visits.order ?? consents.order ?? asked ?? "dmy";
  const optOrder = consents.order ?? order;
  const openDate = visits.order || consents.order ? null : (visits.open ?? consents.open);
  const today = dateStrInTz(now);
  const clock = timeStrInTz(now);

  const out: ReadRows = { good: [], problems: [], past: 0, ended: 0, consentWithoutDate: 0, openDate, dateOrder: order };
  let read = 0;
  for (const { line, cells, numbers } of table.rows) {
    if (++read % 2000 === 0) await breathe();
    // Of several columns the first with a number in it.
    const phoneAt = columns.get("phone")?.find((i) => !isNothing(cells[i] ?? "")) ?? -1;
    const get: Cells = (field) => {
      const at = columns.get(field);
      if (!at) return "";
      if (field === "phone") return cells[phoneAt] ?? "";
      if (at.length === 1) return cells[at[0]] ?? "";
      // Several columns in one note keep their names.
      return at.map((i) => (cells[i] ? `${table.header[i]}: ${cells[i]}` : "")).filter(Boolean).join("\n");
    };
    try {
      let reservation: RowReservation | null = null;
      if (kind === "reservations") {
        const found = readReservation(get, order);
        if (found === "ended") {
          out.ended++;
          continue;
        }
        if (found.date < today || (found.date === today && found.time < clock)) {
          out.past++;
          continue;
        }
        reservation = found;
      }
      const { undated, ...guest } = readGuest(get, !!numbers?.includes(phoneAt), kind, optOrder, now);
      if (undated) out.consentWithoutDate++;
      out.good.push({ line, guest, reservation });
    } catch (err) {
      if (!(err instanceof RowProblem)) throw err;
      out.problems.push({ line, label: labelOf(get), reason: err.message });
    }
  }
  // In the order the days are locked (lib/import/job.ts).
  if (kind === "reservations") {
    out.good.sort((a, b) => {
      const [x, y] = [a.reservation!, b.reservation!];
      return x.date.localeCompare(y.date) || x.time.localeCompare(y.time) || a.line - b.line;
    });
  }
  return out;
}
