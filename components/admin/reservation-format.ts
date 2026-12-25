/**
 * How a reservation is worded in the admin: dates, tables, guests, channels.
 * One place, so the list, the drawer, the dashboard and the notifications
 * say the same thing.
 */
import type { Reservation, ReservationStatus, Table } from "@/lib/types";
import { displayEmail, isWalkInEmail } from "@/lib/guest-placeholder";

export const SOURCE_LABELS: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  directory: "Verzeichnis",
  api: "API",
};

export const STATUS_LABELS: Record<ReservationStatus, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "No-Show",
};

export const OCCASIONS = [
  { value: "", label: "Kein besonderer Anlass" },
  { value: "Geburtstag", label: "Geburtstag" },
  { value: "Jubiläum", label: "Jubiläum" },
  { value: "Business", label: "Geschäftsessen" },
  { value: "Hochzeit", label: "Hochzeit" },
  { value: "Sonstiges", label: "Sonstiges" },
];

function utcDate(dateStr: string): Date | null {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

/** "2026-10-08" → "Do., 08.10.2026" */
export function germanDate(dateStr: string): string {
  const date = utcDate(dateStr);
  if (!date) return dateStr;
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** "2026-10-08" → "08.10." (for lists where the year is clear) */
export function germanDayMonth(dateStr: string): string {
  const [, m, d] = dateStr.split("-");
  return d && m ? `${d}.${m}.` : dateStr;
}

/** "2026-10-08" → "Donnerstag, 8. Oktober" */
export function germanLongDate(dateStr: string): string {
  const date = utcDate(dateStr);
  if (!date) return dateStr;
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(date);
}

export function personsLabel(n: number): string {
  return `${n} ${n === 1 ? "Person" : "Personen"}`;
}

/** "Walk-in" for the anonymous walk-in guest, otherwise the name. */
export function guestName(reservation: Pick<Reservation, "guest" | "source">): string {
  const g = reservation.guest;
  const name = [g?.firstName, g?.lastName].filter(Boolean).join(" ").trim();
  if (reservation.source === "walkin" && (isWalkInEmail(g?.email) || !name)) return "Walk-in";
  return name || "Gast";
}

/** The address to show, never a placeholder. */
export function guestEmail(reservation: Pick<Reservation, "guest">): string {
  return displayEmail(reservation.guest?.email);
}

/** "N1 + N2" for a combination, the table name for one table, "" for none. */
export function tableNames(
  reservation: Pick<Reservation, "tableId" | "table" | "combinedTableIds">,
  tables: Pick<Table, "id" | "name">[],
): string {
  const ids =
    reservation.combinedTableIds && reservation.combinedTableIds.length > 1
      ? reservation.combinedTableIds
      : reservation.tableId
        ? [reservation.tableId]
        : [];
  const names = ids
    .map((id) => tables.find((t) => t.id === id)?.name ?? (id === reservation.tableId ? reservation.table?.name : undefined))
    .filter((n): n is string => Boolean(n));
  if (names.length === 0 && reservation.table?.name) return reservation.table.name;
  return names.join(" + ");
}

/** "Tisch 4" for a table that is only a number: "4 Personen, 1" says nothing. */
export function tableWords(names: string): string {
  return /^\d/.test(names) ? `Tisch ${names}` : names;
}

/**
 * What is different between two states of a reservation, one line each:
 * "Uhrzeit: 19:00 → 20:00". For staff whose change met somebody else's.
 */
export function reservationDifferences(
  before: Reservation,
  after: Reservation,
  tables: Pick<Table, "id" | "name">[],
): string[] {
  const lines: string[] = [];
  const compare = (label: string, from: string, to: string) => {
    if (from !== to) lines.push(`${label}: ${from} → ${to}`);
  };
  const status = (r: Reservation) => (r.declined ? "Abgelehnt" : STATUS_LABELS[r.status]);
  compare("Status", status(before), status(after));
  compare("Datum", germanDate(before.date), germanDate(after.date));
  compare("Uhrzeit", before.time, after.time);
  compare("Personen", String(before.partySize), String(after.partySize));
  compare("Dauer", `${before.durationMinutes} Min.`, `${after.durationMinutes} Min.`);
  compare("Tisch", tableNames(before, tables) || "keiner", tableNames(after, tables) || "keiner");
  compare("Anlass", before.occasion || "keiner", after.occasion || "keiner");
  compare("Telefon der Reservierung", before.phone || "keins", after.phone || "keins");
  // Notes can be long: the field shows them.
  if ((before.notes ?? "") !== (after.notes ?? "")) lines.push("Notizen geändert");
  return lines;
}
