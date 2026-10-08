/**
 * What the admin says after a table was set free by hand. The server
 * completes the visits seated there and names them in its answer
 * (`completedVisits` of `PUT /api/admin/tables/<id>`), so the tables list and
 * the table's panel say the same sentence, also when the day's reservations
 * are not loaded in the browser (S2PP-1, S2CA-2). No imports: client code.
 */
export interface CompletedVisit {
  id: string;
  /** Empty for a party without a name (walk-in). */
  guestName: string;
  time: string;
  partySize: number;
}

/** The notice, or `null` when freeing the table closed no visit. */
export function tableFreedNotice(tableName: string, visits: readonly CompletedVisit[]): string | null {
  if (visits.length === 0) return null;
  if (visits.length > 1) return `Tisch ${tableName} ist frei. ${visits.length} Besuche wurden abgeschlossen.`;
  const name = visits[0].guestName.trim();
  return name
    ? `Tisch ${tableName} ist frei. Der Besuch von ${name} wurde abgeschlossen.`
    : `Tisch ${tableName} ist frei. Der Besuch dort wurde abgeschlossen.`;
}
