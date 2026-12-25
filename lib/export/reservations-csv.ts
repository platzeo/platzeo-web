/** Reservations as rows for a spreadsheet: the data export and the export of the list. */
import type { guests, reservations } from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { displayEmail } from "@/lib/guest-placeholder";
import { reservationTableIds } from "@/lib/table-state";
import { BOOKING_PHONE, germanDateTime, germanDay } from "@/app/api/admin/guests/_lib/export-format";
import type { CsvValue } from "./csv";

const STATUS: Record<string, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
};
const SOURCE: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  directory: "Verzeichnis",
  api: "API",
};

const HEADER = [
  "Datum",
  "Uhrzeit",
  "Personen",
  "Dauer (Minuten)",
  "Status",
  "Tisch",
  "Vorname",
  "Nachname",
  "E-Mail",
  "Telefon",
  BOOKING_PHONE,
  "Anlass",
  "Notizen",
  "Zusatzangaben",
  "Kanal",
  "Angelegt am",
  "Reservierungs-ID",
  "Gast-ID",
];

type Guest = Pick<typeof guests.$inferSelect, "firstName" | "lastName" | "email" | "phone">;

export function reservationRows(
  rows: readonly { reservation: typeof reservations.$inferSelect; guest: Guest | null | undefined }[],
  tableName: ReadonlyMap<string, string>,
  tz: string = DEFAULT_TIMEZONE,
): CsvValue[][] {
  return [
    HEADER,
    ...rows.map(({ reservation: r, guest: g }) => [
      germanDay(r.date),
      r.time.slice(0, 5),
      r.partySize,
      r.durationMinutes,
      STATUS[r.status] ?? r.status,
      reservationTableIds(r).map((id) => tableName.get(id) ?? "").filter(Boolean).join(" + "),
      g?.firstName ?? "",
      g?.lastName ?? "",
      displayEmail(g?.email),
      g?.phone ?? "",
      r.phone ?? "",
      r.occasion ?? "",
      r.notes ?? "",
      (r.customFields ?? []).map((f) => `${f.label}: ${f.value}`).join(" | "),
      SOURCE[r.source] ?? r.source,
      germanDateTime(r.createdAt, tz),
      r.id,
      r.guestId,
    ]),
  ];
}
