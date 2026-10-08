/**
 * The words of a guest deletion (erase.ts): the sentence for the refusal.
 * Pure, so it can be tested without a database.
 */
import { germanDay } from "./export-format";

export type OpenBookings = {
  reservations: Array<{ id: string; date: string; time: string; status: string }>;
  resourceBookings: number;
  eventSignups: number;
};

/** The German sentence for the refusal. */
export function openBookingsMessage(open: OpenBookings): string {
  const parts: string[] = [];
  const n = open.reservations.length;
  if (n > 0) {
    const shown = open.reservations
      .slice(0, 3)
      .map((r) => `${germanDay(r.date)}, ${r.time.slice(0, 5)} Uhr`)
      .join("; ");
    const more = n > 3 ? ` und ${n - 3} weitere` : "";
    parts.push(`${n === 1 ? "eine offene Reservierung" : `${n} offene Reservierungen`} (${shown}${more})`);
  }
  if (open.resourceBookings > 0) {
    parts.push(open.resourceBookings === 1 ? "eine offene Buchung einer Aktivität" : `${open.resourceBookings} offene Buchungen von Aktivitäten`);
  }
  if (open.eventSignups > 0) {
    parts.push(open.eventSignups === 1 ? "eine Anmeldung zu einer kommenden Veranstaltung" : `${open.eventSignups} Anmeldungen zu kommenden Veranstaltungen`);
  }
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} und ${parts[parts.length - 1]}` : parts[0];
  return `Dieser Gast hat noch ${list}. Bitte stornieren Sie diese zuerst oder schließen Sie sie ab, danach können Sie den Gast löschen.`;
}
